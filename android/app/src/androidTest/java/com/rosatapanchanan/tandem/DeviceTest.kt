package com.rosatapanchanan.tandem

import android.Manifest
import android.appwidget.AppWidgetHost
import android.appwidget.AppWidgetHostView
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.net.Uri
import android.os.Bundle
import android.util.Base64
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.CompoundButton
import android.widget.FrameLayout
import android.widget.TextView
import androidx.glance.appwidget.updateAll
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.time.LocalDate
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** The whole path on a device, against a stand-in for Tandem: sign in, list, check off, add offline, draw the widget. */
@RunWith(AndroidJUnit4::class)
class DeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val c = instrumentation.targetContext
    private val today = LocalDate.now()
    private var offline = false
    private val sent = mutableListOf<JSONObject>()
    private val tasks = mutableListOf<JSONObject>()

    private fun row(id: String, title: String, more: JSONObject.() -> Unit = {}) =
        JSONObject().put("id", id).put("title", title).put("done", false).put("priority", 2).put("createdAt", "${today}T00:00:00Z").apply(more)

    private fun serve(server: MockWebServer) = object : Dispatcher() {
        fun json(o: JSONObject, status: Int = 200) = MockResponse().setResponseCode(status).setBody(o.toString())
        override fun dispatch(request: RecordedRequest): MockResponse {
            if (offline) return MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AT_START)
            val base = server.url("").toString().trimEnd('/')
            val body = request.body.readUtf8()
            return when (request.requestUrl!!.encodedPath) {
                "/app-config.json" -> json(JSONObject().put("clientId", "cid").put("signInUrl", base).put("graphqlUrl", "$base/graphql"))
                "/oauth2/token" -> {
                    val claims = Base64.encodeToString("""{"sub":"s","username":"u"}""".toByteArray(), Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
                    json(JSONObject().put("access_token", "h.$claims.s").put("refresh_token", "r").put("expires_in", 3600))
                }
                "/graphql" -> {
                    val q = JSONObject(body)
                    val query = q.getString("query")
                    val vars = q.getJSONObject("variables")
                    val data = JSONObject()
                    when {
                        "listSpaces" in query -> data.put("listSpaces", JSONObject().put("items", JSONArray(listOf(
                            JSONObject().put("id", "f").put("name", "Home").put("members", JSONArray(listOf("s::u"))),
                            JSONObject().put("id", "x").put("name", "Another family").put("members", JSONArray(listOf("z::z"))),
                        ))))
                        "listTaskBySpaceId" in query -> data.put("listTaskBySpaceId", JSONObject().put("items", JSONArray(tasks)))
                        else -> {
                            val input = vars.getJSONObject("input")
                            sent += input
                            val old = tasks.find { it.getString("id") == input.getString("id") }
                            if (old == null) tasks += input else input.keys().forEach { old.put(it, input.get(it)) }
                        }
                    }
                    json(JSONObject().put("data", data))
                }
                else -> MockResponse().setResponseCode(404)
            }
        }
    }

    @Test fun signInListCheckOffAndAddOffline() = runBlocking {
        val server = MockWebServer().apply { start() }
        server.dispatcher = serve(server)
        Api.site = "http://localhost:${server.port}"
        Store.signedOut(c)
        placeWidget()
        shoot("signed-out", "Tap to sign in to Tandem")
        tasks += row("a", "Renew passports") { put("due", "${today.minusDays(3)}"); put("priority", 1) }
        tasks += row("b", "Order Enzo's birthday cake") { put("due", "$today") }
        tasks += row("c", "Book the dentist") { put("due", "${today.plusDays(1)}") }
        tasks += row("d", "Send the holiday photos to everyone in both families once they're sorted") { put("due", "${today.plusDays(5)}") }
        tasks += row("e", "Buy batteries")
        tasks += row("s", "A subtask") { put("parentId", "a") }
        tasks += row("t", "In the trash") { put("deletedAt", "x") }

        // A return address this app didn't ask for is ignored.
        Api.finishSignIn(c, Uri.parse("${Api.REDIRECT}?code=evil&state=nope"))
        assertFalse(Store.state(c).value.signedIn)
        val state = Api.signInUrl(c).getQueryParameter("state")
        Api.finishSignIn(c, Uri.parse("${Api.REDIRECT}?code=ok&state=$state"))
        assertEquals("r", Store.refreshToken(c))
        assertFalse("sign-in must be encrypted", File(c.dataDir, "shared_prefs/tandem.xml").readText().contains(">r<"))

        Api.sync(c)
        TandemWidget().updateAll(c)
        assertEquals("Home", Store.state(c).value.family?.name)
        assertEquals(1, Store.state(c).value.families.size)
        val texts = shoot("list", "Renew passports")
        assertTrue(texts.toString(), "Renew passports" in texts && "Home · 5" in texts)
        assertFalse("A subtask" in texts || "In the trash" in texts)

        offline = true
        // Tap the box beside the cake, the second in the list.
        val box = views().filterIsInstance<CompoundButton>()[1]
        instrumentation.runOnMainSync { box.performClick() }
        for (attempt in 1..50) if (Store.state(c).value.pending.isEmpty()) Thread.sleep(100)
        Actions.add(c, "Milk", null, false)
        TandemWidget().updateAll(c)
        val shown = visible(Store.state(c).value.tasks, Store.state(c).value.pending, "f", today)
        assertTrue(shown.first { it.id == "b" }.done && shown.any { it.title == "Milk" })
        assertTrue(runCatching { Api.sync(c) }.isFailure)
        assertEquals("changes wait for a connection", 2, Store.state(c).value.pending.size)
        shoot("offline", "Milk")

        offline = false
        Api.sync(c)
        assertEquals(0, Store.state(c).value.pending.size)
        assertTrue(sent.first { it.getString("id") == "b" }.getBoolean("done"))
        val milk = sent.first { it.optString("title") == "Milk" }
        assertEquals("s::u", milk.getJSONArray("members").getString(0))
        assertFalse(milk.has("due"))
        assertFalse(Store.state(c).value.tasks.any { it.id == "b" })
        server.shutdown()
        Store.signedOut(c)
    }

    /* ---------- a stand-in home screen, holding the real widget ---------- */

    private lateinit var screen: MainActivity
    private lateinit var home: AppWidgetHostView

    private fun placeWidget() {
        screen = instrumentation.startActivitySync(Intent(c, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) as MainActivity
        instrumentation.uiAutomation.adoptShellPermissionIdentity(Manifest.permission.BIND_APPWIDGET)
        val d = c.resources.displayMetrics.density
        instrumentation.runOnMainSync {
            val host = AppWidgetHost(c, 1)
            val id = host.allocateAppWidgetId()
            val widgets = AppWidgetManager.getInstance(c)
            val size = Bundle().apply {
                putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 340)
                putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, 340)
                putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 300)
                putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 300)
            }
            assertTrue(widgets.bindAppWidgetIdIfAllowed(id, ComponentName(c, TandemWidgetReceiver::class.java), size))
            home = host.createView(screen, id, widgets.getAppWidgetInfo(id))
            host.startListening()
            val at = FrameLayout.LayoutParams((340 * d).toInt(), (300 * d).toInt(), Gravity.TOP or Gravity.CENTER_HORIZONTAL).apply { topMargin = (60 * d).toInt() }
            screen.addContentView(home, at)
        }
    }

    private fun views(): List<View> {
        val all = mutableListOf<View>()
        fun walk(v: View) {
            all += v
            if (v is ViewGroup) for (i in 0 until v.childCount) walk(v.getChildAt(i))
        }
        instrumentation.runOnMainSync { walk(home) }
        return all
    }

    private fun words() = views().filterIsInstance<TextView>().map { it.text.toString() }.filter { it.isNotEmpty() }

    /** Waits for the widget to show [expect], and saves a picture of it. */
    private fun shoot(name: String, expect: String): List<String> {
        for (attempt in 1..100) {
            if (expect in words()) break
            Thread.sleep(200)
        }
        instrumentation.runOnMainSync {
            val b = Bitmap.createBitmap(home.width, home.height, Bitmap.Config.ARGB_8888)
            home.draw(Canvas(b).apply { drawColor(android.graphics.Color.LTGRAY) })
            File(c.getExternalFilesDir(null), "$name.png").outputStream().use { b.compress(Bitmap.CompressFormat.PNG, 90, it) }
        }
        val words = words()
        assertTrue("$name shows $words", expect in words)
        return words
    }
}
