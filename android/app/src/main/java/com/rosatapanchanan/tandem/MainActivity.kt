package com.rosatapanchanan.tandem

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.browser.customtabs.CustomTabsIntent
import androidx.glance.appwidget.updateAll
import androidx.lifecycle.lifecycleScope
import java.io.IOException
import kotlinx.coroutines.launch

/** Sign in, put the widget on the home screen, choose the family. Everything else is in Tandem itself. */
class MainActivity : ComponentActivity() {
    private lateinit var page: LinearLayout
    private var error: String? = null
    private var busy = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val pad = (24 * resources.displayMetrics.density).toInt()
        page = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(pad, pad, pad, pad)
        }
        setContentView(page)
        lifecycleScope.launch { Store.state(this@MainActivity).collect { draw(it) } }
        if (savedInstanceState == null) handle(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    private fun handle(intent: Intent) {
        val back = intent.data?.takeIf { it.toString().startsWith(Api.REDIRECT) } ?: return
        attempt {
            Api.finishSignIn(this, back)
            SyncWorker.regularly(this)
            SyncWorker.now(this)
            TandemWidget().updateAll(this)
        }
    }

    private fun attempt(run: suspend () -> Unit) {
        if (busy) return
        busy = true
        error = null
        draw(Store.state(this).value)
        lifecycleScope.launch {
            try {
                run()
            } catch (e: IOException) {
                error = if (e.message?.startsWith("Tandem") == true) e.message else "Couldn't reach Tandem. Check your connection and try again."
            } catch (e: Refused) {
                error = "Sign-in didn't work: ${e.message}"
            } finally {
                busy = false
                draw(Store.state(this@MainActivity).value)
            }
        }
    }

    private fun draw(s: State) {
        page.removeAllViews()
        text("Tandem", 28f)
        when {
            busy -> text("One moment…", 16f)
            !s.signedIn -> {
                text("Sign in to see your to-dos on your home screen.", 16f)
                button("Sign in") { attempt { CustomTabsIntent.Builder().build().launchUrl(this, Api.signInUrl(this)) } }
            }
            else -> {
                text(s.family?.let { "Showing ${it.name}." } ?: if (s.loaded) "You're not in a family yet. Open Tandem to set one up." else "Loading your families…", 16f)
                s.families.filter { it.id != s.familyId }.forEach { f ->
                    button("Show ${f.name} instead") {
                        Store.update(this) { it.copy(familyId = f.id, tasks = emptyList(), loaded = false) }
                        refresh()
                    }
                }
                val widgets = getSystemService(AppWidgetManager::class.java)
                if (widgets.isRequestPinAppWidgetSupported) {
                    button("Add widget to home screen") { widgets.requestPinAppWidget(ComponentName(this, TandemWidgetReceiver::class.java), null, null) }
                }
                button("Open Tandem") { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(BuildConfig.SITE))) }
                button("Sign out") {
                    attempt {
                        SyncWorker.stop(this)
                        Api.signOut(this)
                        TandemWidget().updateAll(this)
                    }
                }
            }
        }
        error?.let { text(it, 14f) }
    }

    private fun refresh() {
        SyncWorker.now(this)
        lifecycleScope.launch { TandemWidget().updateAll(this@MainActivity) }
    }

    private fun text(t: String, size: Float) = add(TextView(this).apply { text = t; textSize = size; gravity = Gravity.CENTER })
    private fun button(t: String, run: () -> Unit) = add(Button(this).apply { text = t; isAllCaps = false; setOnClickListener { run() } })
    private fun add(v: View) {
        val gap = (8 * resources.displayMetrics.density).toInt()
        page.addView(v, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { setMargins(0, gap, 0, gap) })
    }
}
