package com.rosatapanchanan.tandem

import android.content.Context
import android.net.Uri
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.time.LocalDate
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** The server understood and said no. Trying the same thing again won't help. */
class Refused(message: String) : Exception(message)
class SignedOut : Exception("Signed out")

private const val LIST_SPACES = "query(\$next: String) { listSpaces(limit: 1000, nextToken: \$next) { items { id name members } nextToken } }"
private const val LIST_TASKS =
    "query(\$spaceId: ID!, \$next: String) { listTaskBySpaceId(spaceId: \$spaceId, limit: 1000, nextToken: \$next) { items { id parentId title done priority due createdAt deletedAt } nextToken } }"

/** Every field: open copies of the web app are told about a change with exactly these, so one left out would go blank there. */
private const val ALL =
    "id spaceId parentId title notes tags done doneAt priority due durationMin assignee scheduledStart scheduledEnd calendarEventId aiScore aiReason members deletedAt deletedBy createdAt updatedAt"
private const val CREATE_TASK = "mutation(\$input: CreateTaskInput!) { createTask(input: \$input) { $ALL } }"
private const val UPDATE_TASK = "mutation(\$input: UpdateTaskInput!) { updateTask(input: \$input) { $ALL } }"

/** Talks to Tandem as the signed-in person. */
object Api {
    const val REDIRECT = "com.rosatapanchanan.tandem://signed-in"
    var site = BuildConfig.SITE

    private var config: JSONObject? = null
    private var access: String? = null
    private var accessUntil = 0L
    private val syncing = Mutex()

    /* ---------- sign-in: the browser handles passwords and Google; the app only gets a code ---------- */

    suspend fun signInUrl(c: Context): Uri {
        val cfg = config()
        val verifier = randomToken()
        val state = randomToken()
        Store.put(c, "verifier", verifier)
        Store.put(c, "signInState", state)
        return Uri.parse("${cfg.getString("signInUrl")}/oauth2/authorize").buildUpon()
            .appendQueryParameter("response_type", "code")
            .appendQueryParameter("client_id", cfg.getString("clientId"))
            .appendQueryParameter("redirect_uri", REDIRECT)
            .appendQueryParameter("scope", "openid email")
            .appendQueryParameter("state", state)
            .appendQueryParameter("code_challenge", challengeFor(verifier))
            .appendQueryParameter("code_challenge_method", "S256")
            .build()
    }

    /** Finishes sign-in from the address the browser returned to. Ignores one this app didn't ask for. */
    suspend fun finishSignIn(c: Context, back: Uri) {
        val state = Store.get(c, "signInState")
        val verifier = Store.get(c, "verifier")
        if (state == null || verifier == null || back.getQueryParameter("state") != state) return
        Store.put(c, "signInState", null)
        Store.put(c, "verifier", null)
        val code = back.getQueryParameter("code") ?: throw Refused(back.getQueryParameter("error_description") ?: "Sign-in was cancelled")
        val t = token("grant_type" to "authorization_code", "code" to code, "redirect_uri" to REDIRECT, "code_verifier" to verifier)
        Store.signedIn(c, t.getString("refresh_token"))
    }

    suspend fun signOut(c: Context) {
        val refresh = Store.refreshToken(c)
        Store.signedOut(c)
        access = null
        if (refresh != null) runCatching {
            val cfg = config()
            post("${cfg.getString("signInUrl")}/oauth2/revoke", form("token" to refresh, "client_id" to cfg.getString("clientId")), FORM)
        }
    }

    /* ---------- sync: send what's waiting, then fetch the list ---------- */

    suspend fun sync(c: Context) = syncing.withLock {
        if (!Store.state(c).value.signedIn) return@withLock
        var problem: String? = null
        while (true) {
            val change = Store.state(c).value.pending.firstOrNull() ?: break
            try {
                send(c, change)
            } catch (e: Refused) {
                problem = if (change is Change.Add) "Couldn't add \"${change.title}\"" else "Couldn't save a change"
            }
            Store.update(c) { s ->
                val tasks = when (change) {
                    is Change.SetDone -> s.tasks.map { if (it.id == change.taskId && problem == null) it.copy(done = change.done) else it }
                    is Change.Add -> s.tasks
                }
                s.copy(tasks = tasks, pending = s.pending.drop(1))
            }
        }
        val me = ownerId(accessToken(c))
        // Admins can read every family; keep to the ones this person is in.
        val families = pages(c, LIST_SPACES, "listSpaces", JSONObject()).map(::familyOf).filter { isMember(it.members, me) }.sortedBy { it.name.lowercase() }
        val familyId = Store.state(c).value.familyId?.takeIf { id -> families.any { it.id == id } } ?: families.firstOrNull()?.id
        val tasks = if (familyId == null) emptyList() else {
            pages(c, LIST_TASKS, "listTaskBySpaceId", JSONObject().put("spaceId", familyId))
                .filter { it.text("deletedAt") == null && it.text("parentId") == null && !it.optBoolean("done") }.map(::taskOf)
        }
        Store.update(c) { s ->
            // The family was switched while this was loading: keep the choice; another sync is on its way.
            if (s.familyId != null && s.familyId != familyId && families.any { it.id == s.familyId }) s.copy(families = families)
            else s.copy(families = families, familyId = familyId, tasks = tasks, loaded = true, problem = problem)
        }
    }

    private suspend fun send(c: Context, change: Change) {
        when (change) {
            is Change.SetDone -> gql(
                c, UPDATE_TASK,
                JSONObject().put("input", JSONObject().put("id", change.taskId).put("done", change.done).put("doneAt", if (change.done) change.at else JSONObject.NULL)),
            )
            is Change.Add -> {
                val family = Store.state(c).value.families.find { it.id == change.familyId } ?: throw Refused("No such family")
                val input = JSONObject().put("id", change.id).put("spaceId", change.familyId).put("title", change.title)
                    .put("priority", change.priority).put("done", false).put("members", JSONArray(family.members))
                if (change.due != null) input.put("due", change.due)
                try {
                    gql(c, CREATE_TASK, JSONObject().put("input", input))
                } catch (e: Refused) {
                    // Already saved by an earlier try whose answer never arrived.
                    if (e.message?.contains("conditional request failed", ignoreCase = true) != true) throw e
                }
            }
        }
    }

    private suspend fun pages(c: Context, query: String, name: String, vars: JSONObject): List<JSONObject> {
        val all = mutableListOf<JSONObject>()
        repeat(10) {
            val page = gql(c, query, vars).getJSONObject(name)
            all += page.getJSONArray("items").objects()
            vars.put("next", page.text("nextToken") ?: return all)
        }
        return all
    }

    private suspend fun gql(c: Context, query: String, variables: JSONObject): JSONObject {
        val body = JSONObject().put("query", query).put("variables", variables).toString()
        val url = config().getString("graphqlUrl")
        var r = post(url, body, "application/json", accessToken(c))
        if (r.first == 401) {
            access = null
            r = post(url, body, "application/json", accessToken(c))
        }
        if (r.first == 429 || r.first >= 500) throw IOException("HTTP ${r.first}")
        val o = parse(r.second)
        o.optJSONArray("errors").objects().firstOrNull()?.let { throw Refused(it.optString("message")) }
        return o.optJSONObject("data") ?: throw IOException("HTTP ${r.first}")
    }

    private suspend fun accessToken(c: Context): String {
        access?.takeIf { System.currentTimeMillis() < accessUntil }?.let { return it }
        val refresh = Store.refreshToken(c) ?: run { Store.signedOut(c); throw SignedOut() }
        val t = try {
            token("grant_type" to "refresh_token", "refresh_token" to refresh)
        } catch (e: Refused) {
            Store.signedOut(c)
            throw SignedOut()
        }
        return t.getString("access_token")
    }

    private suspend fun token(vararg fields: Pair<String, String>): JSONObject {
        val cfg = config()
        val (status, text) = post("${cfg.getString("signInUrl")}/oauth2/token", form(*fields, "client_id" to cfg.getString("clientId")), FORM)
        if (status == 429 || status >= 500) throw IOException("HTTP $status")
        val o = parse(text)
        if (status != 200) throw Refused(o.optString("error"))
        access = o.getString("access_token")
        accessUntil = System.currentTimeMillis() + (o.getLong("expires_in") - 120) * 1000
        return o
    }

    private suspend fun config(): JSONObject = config ?: run {
        val (status, text) = request("$site/app-config.json", null, null, null)
        // Until the site is deployed with it, this address answers with the web app's page instead.
        val o = runCatching { JSONObject(text) }.getOrNull()
        if (status != 200 || o == null || !o.has("clientId")) throw IOException("Tandem isn't ready for this app yet")
        o.also { config = it }
    }

    private const val FORM = "application/x-www-form-urlencoded"
    private fun form(vararg f: Pair<String, String>) = f.joinToString("&") { "${it.first}=${URLEncoder.encode(it.second, "UTF-8")}" }
    private fun parse(text: String) = try { JSONObject(text) } catch (e: JSONException) { throw IOException("Unexpected answer", e) }
    private suspend fun post(url: String, body: String, type: String, auth: String? = null) = request(url, body, type, auth)

    private suspend fun request(url: String, body: String?, type: String?, auth: String?): Pair<Int, String> = withContext(Dispatchers.IO) {
        val h = URL(url).openConnection() as HttpURLConnection
        try {
            h.connectTimeout = 15_000
            h.readTimeout = 20_000
            h.instanceFollowRedirects = false
            auth?.let { h.setRequestProperty("Authorization", it) }
            if (body != null) {
                h.requestMethod = "POST"
                h.doOutput = true
                h.setRequestProperty("Content-Type", type)
                h.outputStream.use { it.write(body.toByteArray()) }
            }
            val status = h.responseCode
            status to ((if (status < 400) h.inputStream else h.errorStream)?.use { it.readBytes().decodeToString() } ?: "")
        } finally {
            h.disconnect()
        }
    }
}

/** Changes from the widget and the add box: shown at once, saved on the phone, sent as soon as there's a connection. */
object Actions {
    fun toggle(c: Context, taskId: String) {
        Store.update(c) { s ->
            val now = visible(s.tasks, s.pending, s.familyId, LocalDate.now()).find { it.id == taskId } ?: return@update s
            val waiting = s.pending.filterNot { it is Change.SetDone && it.taskId == taskId }
            s.copy(pending = waiting + Change.SetDone(taskId, !now.done, java.time.Instant.now().toString()), problem = null)
        }
        SyncWorker.now(c)
    }

    fun add(c: Context, title: String, due: String?, high: Boolean): Boolean {
        val family = Store.state(c).value.familyId ?: return false
        val add = Change.Add(java.util.UUID.randomUUID().toString(), family, title, due, if (high) 1 else 2, java.time.Instant.now().toString())
        Store.update(c) { it.copy(pending = it.pending + add, problem = null) }
        SyncWorker.now(c)
        return true
    }
}
