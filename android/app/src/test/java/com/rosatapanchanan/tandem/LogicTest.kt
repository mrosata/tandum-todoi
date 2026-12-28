package com.rosatapanchanan.tandem

import java.time.LocalDate
import java.util.Base64
import java.util.Locale
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LogicTest {
    private val today = LocalDate.of(2026, 12, 28) // a Monday

    @Test fun urgencyMatchesTheWebApp() {
        val t = Task("a", "a", createdAt = "2026-12-28T00:00:00Z")
        assertEquals(20, score(t, today))
        assertEquals(60, score(t.copy(due = "2026-12-28"), today))
        assertEquals(90, score(t.copy(due = "2026-12-01", priority = 1), today))
        assertEquals(30, score(t.copy(createdAt = "2026-01-01T00:00:00Z"), today))
    }

    @Test fun dueLabels() {
        val label = { d: String? -> dueLabel(d, today, Locale.US) }
        assertEquals(listOf("Overdue, Dec 1", "Yesterday", "Today", "Tomorrow", "Fri", "Jan 4", null, null),
            listOf("2026-12-01", "2026-12-27", "2026-12-28", "2026-12-29", "2027-01-01", "2027-01-04", null, "junk").map(label))
    }

    @Test fun unsentChangesShowAtOnce() {
        val tasks = listOf(Task("a", "Later"), Task("b", "Now", due = "2026-12-28"))
        val add = Change.Add("n", "f", "New", "2026-12-28", 1, "2026-12-28T00:00:00Z")
        val shown = visible(tasks, listOf(add, Change.SetDone("a", true, "x"), add.copy(id = "o", familyId = "other")), "f", today)
        assertEquals(listOf("New", "Now", "Later"), shown.map { it.title })
        assertEquals(listOf(false, false, true), shown.map { it.done })
        // Once the server has it, it's listed once.
        assertEquals(1, visible(listOf(Task("n", "New")), listOf(add), "f", today).size)
    }

    @Test fun changesSurviveARestart() {
        listOf(Change.Add("n", "f", "New \"one\"", null, 2, "t"), Change.SetDone("a", false, "t")).forEach {
            assertEquals(it, changeOf(JSONObject(it.json().toString())))
        }
        val t = Task("a", "x", due = null, priority = 3, createdAt = "c")
        assertEquals(t, taskOf(JSONObject(t.json().toString())))
        assertNull(taskOf(JSONObject("""{"id":"a","title":"x","due":null,"priority":null}""")).due)
        assertEquals(2, taskOf(JSONObject("""{"id":"a","title":"x","priority":null}""")).priority)
    }

    @Test fun signIn() {
        assertEquals("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", challengeFor("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"))
        val body = Base64.getUrlEncoder().withoutPadding().encodeToString("""{"sub":"s","username":"u"}""".toByteArray())
        assertEquals("s::u", ownerId("h.$body.s"))
        listOf("s::u", "u", "s").forEach { assertEquals(true, isMember(listOf("x::y", it), "s::u")) }
        assertEquals(false, isMember(listOf("x::y", "su", ""), "s::u"))
    }
}
