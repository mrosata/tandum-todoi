package com.rosatapanchanan.tandem

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.GlanceTheme
import androidx.glance.ImageProvider
import androidx.glance.LocalContext
import androidx.glance.action.Action
import androidx.glance.action.ActionParameters
import androidx.glance.action.actionParametersOf
import androidx.glance.action.actionStartActivity
import androidx.glance.action.clickable
import androidx.glance.appwidget.CheckBox
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.action.ActionCallback
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.components.CircleIconButton
import androidx.glance.appwidget.components.Scaffold
import androidx.glance.appwidget.lazy.LazyColumn
import androidx.glance.appwidget.lazy.items
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.updateAll
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.padding
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextAlign
import androidx.glance.text.TextDecoration
import androidx.glance.text.TextStyle
import java.time.LocalDate

class TandemWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget = TandemWidget()
    override fun onEnabled(context: Context) {
        super.onEnabled(context)
        SyncWorker.regularly(context)
        SyncWorker.now(context)
    }
}

private val TASK = ActionParameters.Key<String>("task")

class ToggleAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        Actions.toggle(context, parameters[TASK] ?: return)
        TandemWidget().updateAll(context)
    }
}

class RefreshAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) = SyncWorker.now(context)
}

private fun openTandem(path: String = "/") = Intent(Intent.ACTION_VIEW, Uri.parse(BuildConfig.SITE + path))

class TandemWidget : GlanceAppWidget() {
    override suspend fun provideGlance(context: Context, id: GlanceId) = provideContent {
        val state by Store.state(context).collectAsState()
        GlanceTheme { Content(state) }
    }
}

@Composable
private fun Content(s: State) {
    val today = LocalDate.now()
    val tasks = visible(s.tasks, s.pending, s.familyId, today)
    Scaffold(titleBar = { Header(s, tasks.count { !it.done }) }, horizontalPadding = 8.dp) {
        when {
            !s.signedIn -> Message("Tap to sign in to Tandem", actionStartActivity<MainActivity>())
            !s.loaded && tasks.isEmpty() -> Message("Loading your to-dos…", actionRunCallback<RefreshAction>())
            tasks.isEmpty() -> Message("Nothing to do. Enjoy it.", actionStartActivity(openTandem()))
            else -> LazyColumn(GlanceModifier.fillMaxSize()) {
                items(tasks.take(100), { it.id.hashCode().toLong() }) { TaskRow(it, today) }
            }
        }
    }
}

@Composable
private fun Header(s: State, open: Int) {
    Row(GlanceModifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 8.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(GlanceModifier.defaultWeight().clickable(actionStartActivity(openTandem()))) {
            Text(
                (s.family?.name ?: "Tandem") + if (s.loaded) " · $open" else "",
                style = TextStyle(GlanceTheme.colors.onSurface, 16.sp, FontWeight.Bold),
                maxLines = 1,
            )
            val note = s.problem ?: if (s.pending.isNotEmpty()) "Saving…" else null
            if (note != null) {
                Text(note, style = TextStyle(if (s.problem != null) GlanceTheme.colors.error else GlanceTheme.colors.onSurfaceVariant, 12.sp), maxLines = 1)
            }
        }
        if (s.signedIn) {
            CircleIconButton(ImageProvider(R.drawable.ic_refresh), "Refresh", actionRunCallback<RefreshAction>(), backgroundColor = null)
            CircleIconButton(ImageProvider(R.drawable.ic_add), LocalContext.current.getString(R.string.add_title), actionStartActivity<AddActivity>())
        }
    }
}

@Composable
private fun TaskRow(t: Task, today: LocalDate) {
    Row(GlanceModifier.fillMaxWidth().padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        CheckBox(t.done, actionRunCallback<ToggleAction>(actionParametersOf(TASK to t.id)))
        Column(GlanceModifier.defaultWeight().padding(start = 4.dp, end = 8.dp).clickable(actionStartActivity(openTandem("/?task=${Uri.encode(t.id)}")))) {
            Text(
                t.title,
                style = TextStyle(
                    if (t.done) GlanceTheme.colors.onSurfaceVariant else GlanceTheme.colors.onSurface,
                    15.sp,
                    textDecoration = if (t.done) TextDecoration.LineThrough else null,
                ),
                maxLines = 2,
            )
            val late = isOverdue(t.due, today)
            val meta = listOfNotNull(dueLabel(t.due, today), if (t.priority == 1) "High" else null).joinToString(" · ")
            if (meta.isNotEmpty() && !t.done) {
                Text(meta, style = TextStyle(if (late) GlanceTheme.colors.error else GlanceTheme.colors.onSurfaceVariant, 12.sp), maxLines = 1)
            }
        }
    }
}

@Composable
private fun Message(text: String, onTap: Action) {
    Box(GlanceModifier.fillMaxSize().padding(16.dp).clickable(onTap), contentAlignment = Alignment.Center) {
        Text(text, style = TextStyle(GlanceTheme.colors.onSurfaceVariant, 15.sp, textAlign = TextAlign.Center))
    }
}
