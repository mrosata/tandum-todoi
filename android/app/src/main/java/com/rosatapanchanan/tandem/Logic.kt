package com.rosatapanchanan.tandem

import java.security.MessageDigest
import java.time.LocalDate
import java.time.format.TextStyle
import java.time.temporal.ChronoUnit
import java.util.Base64
import java.util.Locale
import org.json.JSONArray
import org.json.JSONObject

/** Plain rules with no Android in them, matching the web app (src/lib/priority.ts and due.ts). */
data class Task(
    val id: String,
    val title: String,
    val due: String? = null,
    val priority: Int = 2,
    val createdAt: String? = null,
    val done: Boolean = false,
)

data class Family(val id: String, val name: String, val members: List<String>)

/** A change made on the phone that the server doesn't have yet. */
sealed interface Change {
    data class SetDone(val taskId: String, val done: Boolean, val at: String) : Change
    data class Add(val id: String, val familyId: String, val title: String, val due: String?, val priority: Int, val at: String) : Change
}

/** A new to-do with no date chosen is due in a week, so nothing lingers. */
fun defaultDue(today: LocalDate): String = today.plusDays(7).toString()

fun score(t: Task, today: LocalDate): Int {
    var s = when (t.priority) { 1 -> 40.0; 3 -> 8.0; 4 -> 0.0; else -> 20.0 }
    dayOf(t.due)?.let {
        val days = ChronoUnit.DAYS.between(today, it)
        s += when { days < 0 -> 50; days == 0L -> 40; days == 1L -> 30; days <= 3 -> 20; days <= 7 -> 10; else -> 0 }
    }
    dayOf(t.createdAt?.take(10))?.let { s += (ChronoUnit.DAYS.between(it, today) / 3.0).coerceIn(0.0, 10.0) }
    return Math.round(s).toInt().coerceAtMost(100)
}

private fun dayOf(s: String?): LocalDate? = s?.let { runCatching { LocalDate.parse(it) }.getOrNull() }

fun isOverdue(due: String?, today: LocalDate) = dayOf(due)?.isBefore(today) == true

fun dueLabel(due: String?, today: LocalDate, locale: Locale = Locale.getDefault()): String? {
    val d = dayOf(due) ?: return null
    val days = ChronoUnit.DAYS.between(today, d)
    val date = "${d.month.getDisplayName(TextStyle.SHORT, locale)} ${d.dayOfMonth}"
    return when {
        days == -1L -> "Yesterday"
        days < 0 -> "Overdue, $date"
        days == 0L -> "Today"
        days == 1L -> "Tomorrow"
        days < 7 -> d.dayOfWeek.getDisplayName(TextStyle.SHORT, locale)
        else -> date
    }
}

/**
 * What the widget lists: the server's tasks with unsent changes laid over them, most urgent first. Something
 * checked off stays, crossed out, until the next refresh, so a wrong tap can be undone.
 */
fun visible(tasks: List<Task>, pending: List<Change>, familyId: String?, today: LocalDate): List<Task> {
    val added = pending.filterIsInstance<Change.Add>()
        .filter { a -> a.familyId == familyId && tasks.none { it.id == a.id } }
        .map { Task(it.id, it.title, it.due, it.priority, it.at) }
    val done = pending.filterIsInstance<Change.SetDone>().associate { it.taskId to it.done }
    return (tasks + added).map { t -> done[t.id]?.let { t.copy(done = it) } ?: t }
        .sortedWith(compareByDescending<Task> { score(it, today) }.thenBy { it.title.lowercase() })
}

/* ---------- sign-in ---------- */

private fun b64(b: ByteArray) = Base64.getUrlEncoder().withoutPadding().encodeToString(b)
fun randomToken(): String = b64(ByteArray(32).also { java.security.SecureRandom().nextBytes(it) })
fun challengeFor(verifier: String): String = b64(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray()))

/** How Tandem names a person in member lists: "<sub>::<username>", from their access token. */
fun ownerId(accessToken: String): String {
    val claims = JSONObject(String(Base64.getUrlDecoder().decode(accessToken.split(".")[1])))
    return "${claims.getString("sub")}::${claims.getString("username")}"
}

/** Whether [me] is in a member list. Some are stored as just the username or ID, so those count too. */
fun isMember(members: List<String>, me: String): Boolean = members.any { it == me || it in me.split("::") }

/* ---------- JSON ---------- */

fun JSONObject.text(key: String): String? = if (isNull(key)) null else optString(key).ifEmpty { null }
fun JSONArray?.objects(): List<JSONObject> = if (this == null) emptyList() else (0 until length()).mapNotNull { optJSONObject(it) }
fun JSONArray?.strings(): List<String> = if (this == null) emptyList() else (0 until length()).filter { !isNull(it) }.map { getString(it) }

fun taskOf(o: JSONObject) =
    Task(o.getString("id"), o.getString("title"), o.text("due"), o.optInt("priority", 2), o.text("createdAt"), o.optBoolean("done"))

fun Task.json(): JSONObject =
    JSONObject().put("id", id).put("title", title).put("due", due).put("priority", priority).put("createdAt", createdAt).put("done", done)

fun familyOf(o: JSONObject) = Family(o.getString("id"), o.getString("name"), o.optJSONArray("members").strings())
fun Family.json(): JSONObject = JSONObject().put("id", id).put("name", name).put("members", JSONArray(members))

fun Change.json(): JSONObject = when (this) {
    is Change.SetDone -> JSONObject().put("kind", "done").put("taskId", taskId).put("done", done).put("at", at)
    is Change.Add -> JSONObject().put("kind", "add").put("id", id).put("familyId", familyId).put("title", title)
        .put("due", due).put("priority", priority).put("at", at)
}

fun changeOf(o: JSONObject): Change =
    if (o.getString("kind") == "add") {
        Change.Add(o.getString("id"), o.getString("familyId"), o.getString("title"), o.text("due"), o.getInt("priority"), o.getString("at"))
    } else {
        Change.SetDone(o.getString("taskId"), o.getBoolean("done"), o.getString("at"))
    }
