package com.rosatapanchanan.tandem

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONArray
import org.json.JSONObject

data class State(
    val signedIn: Boolean = false,
    val families: List<Family> = emptyList(),
    val familyId: String? = null,
    val tasks: List<Task> = emptyList(),
    val pending: List<Change> = emptyList(),
    val loaded: Boolean = false,
    val problem: String? = null,
) {
    val family get() = families.find { it.id == familyId }
}

/** What the widget shows, kept on the phone so it's there at once and offline. One copy for the whole app. */
object Store {
    private var flow: MutableStateFlow<State>? = null

    private fun prefs(c: Context) = c.applicationContext.getSharedPreferences("tandem", Context.MODE_PRIVATE)

    @Synchronized
    private fun current(c: Context): MutableStateFlow<State> = flow ?: MutableStateFlow(read(c)).also { flow = it }

    fun state(c: Context): StateFlow<State> = current(c).asStateFlow()

    @Synchronized
    fun update(c: Context, change: (State) -> State): State {
        val next = change(current(c).value)
        val o = JSONObject()
            .put("families", JSONArray(next.families.map { it.json() }))
            .put("familyId", next.familyId)
            .put("tasks", JSONArray(next.tasks.map { it.json() }))
            .put("pending", JSONArray(next.pending.map { it.json() }))
            .put("loaded", next.loaded)
            .put("problem", next.problem)
        prefs(c).edit().putString("state", o.toString()).commit()
        current(c).value = next
        return next
    }

    private fun read(c: Context): State {
        val signedIn = prefs(c).contains("refresh")
        val o = prefs(c).getString("state", null)?.let { runCatching { JSONObject(it) }.getOrNull() } ?: return State(signedIn)
        return State(
            signedIn,
            o.optJSONArray("families").objects().map(::familyOf),
            o.text("familyId"),
            o.optJSONArray("tasks").objects().map(::taskOf),
            o.optJSONArray("pending").objects().map(::changeOf),
            o.optBoolean("loaded"),
            o.text("problem"),
        )
    }

    fun signedIn(c: Context, refreshToken: String) {
        prefs(c).edit().putString("refresh", Vault.lock(refreshToken)).commit()
        update(c) { State(signedIn = true) }
    }

    fun refreshToken(c: Context): String? = prefs(c).getString("refresh", null)?.let { Vault.unlock(it) }

    /** Forgets everything on this phone. */
    fun signedOut(c: Context) {
        prefs(c).edit().clear().commit()
        update(c) { State() }
    }

    /** Small values that have to outlive the app while the browser is open for sign-in. */
    fun put(c: Context, key: String, value: String?) = prefs(c).edit().putString(key, value).commit()
    fun get(c: Context, key: String): String? = prefs(c).getString(key, null)
}

/** Encrypts the sign-in with a key that never leaves this phone's key store. */
private object Vault {
    private const val ALIAS = "tandem"

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(
                KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .build(),
            )
            generateKey()
        }
    }

    fun lock(text: String): String {
        val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
        return Base64.encodeToString(c.iv + c.doFinal(text.toByteArray()), Base64.NO_WRAP)
    }

    fun unlock(stored: String): String? = runCatching {
        val b = Base64.decode(stored, Base64.NO_WRAP)
        val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, b, 0, 12)) }
        String(c.doFinal(b, 12, b.size - 12))
    }.getOrNull()
}
