package com.rosatapanchanan.tandem

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.net.Uri
import android.util.Base64
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.glance.appwidget.ExperimentalGlanceRemoteViewsApi
import androidx.glance.appwidget.compose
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
        assertEquals("Home", Store.state(c).value.family?.name)
        assertEquals(1, Store.state(c).value.families.size)
        val texts = shoot("list", "Renew passports")
        assertTrue(texts.toString(), "Renew passports" in texts && "Home · 5" in texts)
        assertFalse("A subtask" in texts || "In the trash" in texts)

        offline = true
        Actions.toggle(c, "b")
        Actions.add(c, "Milk", null, false)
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

    /** Puts the real widget on screen, waits for [expect], saves a picture, and returns the words on it. */
    @OptIn(ExperimentalGlanceRemoteViewsApi::class)
    private suspend fun shoot(name: String, expect: String): List<String> {
        val views = TandemWidget().compose(c, size = DpSize(340.dp, 300.dp))
        val screen = instrumentation.startActivitySync(Intent(c, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        val d = c.resources.displayMetrics.density
        val frame = FrameLayout(screen)
        val words = mutableListOf<String>()
        fun walk(v: View) {
            if (v is TextView && v.text.isNotEmpty()) words += v.text.toString()
            if (v is ViewGroup) for (i in 0 until v.childCount) walk(v.getChildAt(i))
        }
        instrumentation.runOnMainSync {
            frame.addView(views.apply(screen, frame))
            screen.addContentView(frame, ViewGroup.LayoutParams((340 * d).toInt(), (300 * d).toInt()))
        }
        // The list fills in a moment after the rest.
        for (attempt in 1..50) {
            Thread.sleep(100)
            instrumentation.runOnMainSync { words.clear(); walk(frame) }
            if (expect in words) break
        }
        instrumentation.runOnMainSync {
            val b = Bitmap.createBitmap(frame.width, frame.height, Bitmap.Config.ARGB_8888)
            frame.draw(Canvas(b).apply { drawColor(android.graphics.Color.LTGRAY) })
            File(c.getExternalFilesDir(null), "$name.png").outputStream().use { b.compress(Bitmap.CompressFormat.PNG, 90, it) }
            screen.finish()
        }
        assertTrue("$name shows $words", expect in words)
        return words
    }
}
