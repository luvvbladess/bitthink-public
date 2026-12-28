package space.bitsync.android

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Typeface
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.google.android.material.bottomsheet.BottomSheetBehavior
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import org.json.JSONArray
import org.json.JSONObject

internal fun MainActivity.showShareDialog() {
    if (cid.isBlank()) {
        notice("Сначала откройте беседу")
        return
    }
    background {
        try {
            val status = JSONObject(api.api("/conversations/$cid/share"))
            ui { renderShareSheet(status) }
        } catch (e: Exception) {
            ui { notice(e.message ?: "Не удалось загрузить настройки доступа") }
        }
    }
}

private fun MainActivity.renderShareSheet(initial: JSONObject) {
    val p = activePalette()
    val sheet = BottomSheetDialog(this)
    val panel = column().apply { setPadding(dp(20), dp(10), dp(20), dp(24)) }
    val handle = View(this).apply { background = ThemeEngine.pillDrawable(this@renderShareSheet, p.muted); alpha = 0.45f }
    panel.addView(FrameLayout(this).apply { addView(handle, FrameLayout.LayoutParams(dp(36), dp(4), Gravity.CENTER)) }, lp(-1, dp(16)))
    panel.addView(TextView(this).apply {
        text = "Совместный доступ"
        textSize = 18f; setTextColor(p.ink)
        typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
        setPadding(0, dp(4), 0, dp(12))
    })
    val contentBox = column()
    panel.addView(contentBox, lp())

    fun populate(status: JSONObject) {
        contentBox.removeAllViews()
        val shared = status.optBoolean("shared", false)
        val token = status.optString("token").takeIf { it.isNotBlank() && it != "null" }
        val role = status.optString("role", "owner")
        val people = status.optJSONArray("people") ?: JSONArray()

        if (shared && token != null) {
            val link = "https://bit-think.space/join/$token"
            contentBox.addView(TextView(this).apply {
                text = link; textSize = 13f; setTextColor(p.accent)
                setPadding(dp(12), dp(10), dp(12), dp(10))
                background = ThemeEngine.cardDrawable(this@renderShareSheet, p, 12, elevated = true)
            }, lp().apply { bottomMargin = dp(10) })
            contentBox.addView(filledButton("Поделиться ссылкой") {
                startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, link), "Пригласить в беседу"))
            }, lp().apply { bottomMargin = dp(6) })
            contentBox.addView(textButton("Скопировать ссылку") {
                (getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText("Bit-Think invite", link))
                notice("Ссылка скопирована")
            }, lp())
        } else if (!shared && role == "owner") {
            contentBox.addView(body("Создайте ссылку, чтобы пригласить коллег в эту беседу."), lp().apply { bottomMargin = dp(12) })
            contentBox.addView(filledButton("Создать ссылку-приглашение") {
                background {
                    val next = JSONObject(api.api("/conversations/$cid/share", JSONObject()))
                    ui { populate(next); notice("Ссылка создана") }
                }
            }, lp())
        }

        if (people.length() > 0) {
            contentBox.addView(TextView(this).apply {
                text = "Участники (${people.length()})"; textSize = 13f; setTextColor(p.muted)
                setPadding(0, dp(16), 0, dp(8))
            })
            for (i in 0 until people.length()) {
                val person = people.getJSONObject(i)
                val label = person.optString("name", "Участник") + if (person.optBoolean("owner")) " · владелец" else ""
                contentBox.addView(TextView(this).apply { text = label; textSize = 14f; setTextColor(p.ink); setPadding(0, dp(4), 0, dp(4)) })
            }
        }

        if (shared) {
            contentBox.addView(textButton("Чат «Между собой»") { sheet.dismiss(); showRoomChat() }, lp().apply { topMargin = dp(12) })
        }
        if (shared && role == "owner") {
            contentBox.addView(textButton("Отозвать ссылку") {
                MaterialAlertDialogBuilder(this@renderShareSheet).setTitle("Отозвать ссылку?")
                    .setNegativeButton("Отмена", null).setPositiveButton("Отозвать") { _, _ ->
                        background {
                            api.request("/conversations/$cid/share", "DELETE")
                            ui { notice("Ссылка отозвана"); sheet.dismiss() }
                        }
                    }.show()
            }, lp())
        }
    }

    populate(initial)
    sheet.setContentView(panel)
    sheet.setOnShowListener {
        sheet.findViewById<FrameLayout>(com.google.android.material.R.id.design_bottom_sheet)
            ?.background = ThemeEngine.cardDrawable(this, p, 24, elevated = false)
        LiquidGlass.applyWindowGlassBlur(sheet.window, p, 22)
    }
    sheet.show()
}

internal fun MainActivity.showRoomChat() {
    if (cid.isBlank()) {
        notice("Откройте совместную беседу")
        return
    }
    val p = activePalette()
    val sheet = BottomSheetDialog(this)
    val panel = column().apply { setPadding(dp(16), dp(10), dp(16), dp(16)) }
    val handle = View(this).apply { background = ThemeEngine.pillDrawable(this@showRoomChat, p.muted); alpha = 0.45f }
    panel.addView(FrameLayout(this).apply { addView(handle, FrameLayout.LayoutParams(dp(36), dp(4), Gravity.CENTER)) }, lp(-1, dp(16)))
    panel.addView(TextView(this).apply {
        text = "Между собой"
        textSize = 17f; setTextColor(p.ink); typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
    })
    panel.addView(TextView(this).apply {
        text = "ИИ не видит эти сообщения"
        textSize = 12f; setTextColor(p.muted); setPadding(0, dp(2), 0, dp(10))
    })

    val scroll = ScrollView(this)
    val messagesBox = column().apply { setPadding(0, dp(4), 0, dp(8)) }
    scroll.addView(messagesBox)
    panel.addView(scroll, lp(-1, dp(320)))

    val inputRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
    val (box, edit) = field("Сообщение участникам", View.generateViewId(), InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES)
    inputRow.addView(box, LinearLayout.LayoutParams(0, -2, 1f).apply { marginEnd = dp(8) })
    val sendBtn = filledButton("Отпр.") {
        val text = edit.text.toString().trim()
        if (text.isBlank()) return@filledButton
        edit.setText("")
        background {
            api.api("/conversations/$cid/asides", JSONObject().put("content", text))
            val list = JSONArray(api.api("/conversations/$cid/asides"))
            ui { renderAsides(messagesBox, scroll, list, p) }
        }
    }.apply { minWidth = dp(72) }
    inputRow.addView(sendBtn, lp(-2, dp(52)))
    panel.addView(inputRow, lp().apply { topMargin = dp(8) })

    val poller = Handler(Looper.getMainLooper())
    var alive = true
    fun poll() {
        if (!alive) return
        background {
            runCatching { JSONArray(api.api("/conversations/$cid/asides")) }.getOrNull()?.let { arr ->
                ui { if (alive) renderAsides(messagesBox, scroll, arr, p) }
            }
            poller.postDelayed({ poll() }, 4000L)
        }
    }
    sheet.setOnDismissListener { alive = false; poller.removeCallbacksAndMessages(null) }
    sheet.setContentView(panel)
    sheet.setOnShowListener {
        sheet.findViewById<FrameLayout>(com.google.android.material.R.id.design_bottom_sheet)
            ?.background = ThemeEngine.cardDrawable(this, p, 24, elevated = false)
        LiquidGlass.applyWindowGlassBlur(sheet.window, p, 22)
        sheet.behavior.state = BottomSheetBehavior.STATE_EXPANDED
        sheet.behavior.skipCollapsed = true
    }
    sheet.show()
    poll()
}

private fun MainActivity.renderAsides(box: LinearLayout, scroll: ScrollView, arr: JSONArray, p: PaletteColors) {
    box.removeAllViews()
    if (arr.length() == 0) {
        box.addView(body("Пока пусто. Напишите коллегам здесь."))
        return
    }
    for (i in 0 until arr.length()) {
        val m = arr.getJSONObject(i)
        val mine = m.optBoolean("mine", false)
        val author = m.optJSONObject("author")?.optString("name", "Участник") ?: "Участник"
        val bubble = column().apply {
            setPadding(dp(12), dp(8), dp(12), dp(8))
            background = ThemeEngine.cardDrawable(this@renderAsides, p, 14, elevated = !mine, selected = mine)
        }
        if (!mine) bubble.addView(TextView(this).apply { text = author; textSize = 11f; setTextColor(p.accent); typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL) })
        bubble.addView(TextView(this).apply { text = m.optString("content"); textSize = 14f; setTextColor(p.ink) })
        box.addView(bubble, lp(-2, -2).apply {
            gravity = if (mine) Gravity.END else Gravity.START
            bottomMargin = dp(8)
        })
    }
    scroll.post { scroll.fullScroll(View.FOCUS_DOWN) }
}

internal fun MainActivity.handleJoinDeepLink(token: String) {
    if (token.isBlank()) return
    background {
        try {
            val res = JSONObject(api.api("/share/$token/join", JSONObject()))
            val joinedId = res.optString("id")
            val joinedTitle = res.optString("title", "Общая беседа")
            ui {
                if (joinedId.isNotBlank()) {
                    selectConversation(joinedId, joinedTitle)
                    notice("Вы присоединились к беседе")
                }
            }
        } catch (e: Exception) {
            ui { notice(e.message ?: "Ссылка недействительна или отозвана") }
        }
    }
}
