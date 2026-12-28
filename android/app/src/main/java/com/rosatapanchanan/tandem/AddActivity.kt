package com.rosatapanchanan.tandem

import android.content.Intent
import android.os.Bundle
import android.text.InputFilter
import android.text.InputType
import android.view.Gravity
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.RadioButton
import android.widget.RadioGroup
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.glance.appwidget.updateAll
import androidx.lifecycle.lifecycleScope
import java.time.LocalDate
import kotlinx.coroutines.launch

/** The small box behind the widget's + button. */
class AddActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Store.state(this).value.familyId == null) {
            startActivity(Intent(this, MainActivity::class.java))
            finish()
            return
        }
        setTitle(R.string.add_title)
        val pad = (20 * resources.displayMetrics.density).toInt()
        val title = EditText(this).apply {
            id = R.id.title
            hint = "What needs doing?"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            imeOptions = EditorInfo.IME_ACTION_DONE
            filters = arrayOf(InputFilter.LengthFilter(500))
        }
        val dates = RadioGroup(this).apply { orientation = LinearLayout.VERTICAL }
        listOf("Due in a week", "Today", "Tomorrow", "No date").forEachIndexed { i, label ->
            dates.addView(RadioButton(this).apply { id = i + 1; text = label })
        }
        dates.check(1)
        val high = CheckBox(this).apply { text = "High priority" }

        fun save() {
            val text = title.text.toString().trim().replace(Regex("\\s+"), " ")
            if (text.isEmpty()) return finish()
            val today = LocalDate.now()
            val due = when (dates.checkedRadioButtonId) { 2 -> today.toString(); 3 -> today.plusDays(1).toString(); 4 -> null; else -> defaultDue(today) }
            if (!Actions.add(this, text, due, high.isChecked)) {
                Toast.makeText(this, "Couldn't add it. Open Tandem Widget and sign in.", Toast.LENGTH_LONG).show()
                return
            }
            lifecycleScope.launch {
                TandemWidget().updateAll(this@AddActivity)
                finish()
            }
        }
        title.setOnEditorActionListener { _, action, _ -> (action == EditorInfo.IME_ACTION_DONE).also { if (it) save() } }
        val add = Button(this).apply { text = "Add"; isAllCaps = false; setOnClickListener { save() } }
        setContentView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad / 2, pad, pad)
            addView(title)
            addView(dates)
            addView(high)
            addView(add, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { gravity = Gravity.END })
        })
        title.requestFocus()
    }
}
