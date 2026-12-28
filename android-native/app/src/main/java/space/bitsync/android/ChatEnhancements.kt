package space.bitsync.android

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.text.InputType
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import org.json.JSONObject
import java.io.File
import java.util.UUID

internal data class CodeSnippet(val lang: String, val code: String)

internal object CodeExtractor {
    private val FENCE = Regex("```([a-zA-Z0-9_+-]*)\\s*\\n([\\s\\S]*?)```")

    fun extract(markdown: String): List<CodeSnippet> {
        if (!markdown.contains("```")) return emptyList()
        return FENCE.findAll(markdown).map { m ->
            CodeSnippet(m.groupValues[1].trim().lowercase().ifBlank { "text" }, m.groupValues[2].trimEnd())
        }.filter { it.code.isNotBlank() }.take(8).toList()
    }
}

internal fun MainActivity.bindCodeActionChips(container: LinearLayout, markdown: String) {
    container.removeAllViews()
    val snippets = CodeExtractor.extract(markdown)
    if (snippets.isEmpty()) {
        container.visibility = View.GONE
        return
    }
    container.visibility = View.VISIBLE
    val p = activePalette()
    val hs = HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false }
    val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
    snippets.forEach { snippet ->
        val isVisual = snippet.lang in listOf("mermaid", "svg", "html")
        val copyChip = TextView(this).apply {
            text = "Копировать ${if (snippet.lang == "text") "код" else snippet.lang}"
            textSize = 12.5f
            typeface = Fonts.bodyMedium(this@bindCodeActionChips)
            setTextColor(p.secondary)
            minHeight = dp(44); gravity = Gravity.CENTER
            setPadding(dp(14), dp(10), dp(14), dp(10))
            background = ThemeEngine.pillDrawable(this@bindCodeActionChips, p.surface, p.stroke, 1f)
            isClickable = true; isFocusable = true
            MotionEngine.attachTactilePress(this)
            setOnClickListener {
                (getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager)
                    .setPrimaryClip(ClipData.newPlainText("Code", snippet.code))
                notice("Код скопирован")
            }
        }
        row.addView(copyChip, LinearLayout.LayoutParams(-2, -2).apply { marginEnd = dp(8) })

        val openChip = TextView(this).apply {
            text = if (isVisual) "На холст (${snippet.lang})" else "Открыть код"
            textSize = 12.5f
            typeface = Fonts.bodyMedium(this@bindCodeActionChips)
            setTextColor(p.accent)
            minHeight = dp(44); gravity = Gravity.CENTER
            setPadding(dp(14), dp(10), dp(14), dp(10))
            background = ThemeEngine.pillDrawable(this@bindCodeActionChips, p.accentSoft, p.accent, 0.75f)
            isClickable = true; isFocusable = true
            MotionEngine.attachTactilePress(this)
            setOnClickListener { openSnippetOnCanvas(snippet) }
        }
        row.addView(openChip, LinearLayout.LayoutParams(-2, -2).apply { marginEnd = dp(8) })
    }
    hs.addView(row)
    container.addView(hs, lp().apply { topMargin = dp(8) })
}

internal fun MainActivity.openSnippetOnCanvas(snippet: CodeSnippet) {
    background {
        val ext = when (snippet.lang) {
            "mermaid" -> "html"
            "svg" -> "svg"
            "html", "htm" -> "html"
            else -> "txt"
        }
        val content = when (snippet.lang) {
            "mermaid" -> CanvasDocument.wrapMermaid(snippet.code, activePalette().isDark)
            "svg" -> snippet.code
            "html", "htm" -> snippet.code
            else -> snippet.code
        }
        val dir = File(cacheDir, "previews").apply { mkdirs() }
        val file = File(dir, "snippet-${UUID.randomUUID()}.$ext")
        file.writeText(content, Charsets.UTF_8)
        val title = when (snippet.lang) {
            "mermaid" -> "Диаграмма Mermaid"
            "svg" -> "Графика SVG"
            "html", "htm" -> "HTML-результат"
            else -> "Код (${snippet.lang})"
        }
        val result = NativeResult("file://${file.absolutePath}", title, cid)
        ui { openResult(result) }
    }
}

internal fun MainActivity.showFeedbackDialog(row: MainActivity.MessageRow) {
    val msgId = row.id.substringAfterLast('_').toIntOrNull()
    if (cid.isBlank() || msgId == null || msgId <= 0) {
        notice("Отзыв доступен для сохранённых ответов")
        return
    }
    val reasons = arrayOf(
        "Неточный или ошибочный ответ",
        "Неполный ответ",
        "Не учтена правка",
        "Слишком медленно"
    )
    val codes = arrayOf("incorrect", "incomplete", "missed_edit", "slow")
    MaterialAlertDialogBuilder(this)
        .setTitle("Сообщить о проблеме")
        .setItems(reasons) { _, idx ->
            background {
                api.api("/conversations/$cid/messages/$msgId/feedback", JSONObject().put("reason", codes[idx]))
                ui { notice("Спасибо! Отзыв отправлен.") }
            }
        }
        .setNegativeButton("Отмена", null)
        .show()
}

internal fun MainActivity.editUserMessage(row: MainActivity.MessageRow, position: Int) {
    if (cid.isBlank()) return
    val (box, edit) = field("Изменить сообщение", View.generateViewId(), InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE)
    edit.setSingleLine(false); edit.minLines = 2; edit.maxLines = 8; edit.setText(row.text)
    box.setPadding(dp(20), dp(8), dp(20), 0)
    MaterialAlertDialogBuilder(this)
        .setTitle("Редактировать и переотправить")
        .setMessage("Ответы после этого сообщения будут заменены.")
        .setView(box)
        .setNegativeButton("Отмена", null)
        .setPositiveButton("Отправить") { _, _ ->
            val updated = edit.text.toString().trim()
            if (updated.isBlank()) return@setPositiveButton
            val parsedId = row.id.substringAfterLast('_').toIntOrNull()
            val keepCount = parsedId ?: position.coerceAtLeast(0)
            background {
                try {
                    api.api("/conversations/$cid/messages/truncate", JSONObject().put("keep_count", keepCount))
                    ui {
                        composerTextSet(updated)
                        submitFromEnhancement()
                    }
                } catch (e: Exception) {
                    ui { notice(e.message ?: "Не удалось изменить сообщение") }
                }
            }
        }
        .show()
}

internal fun MainActivity.showDialogueJump() {
    val userTurns = currentRows().mapIndexedNotNull { idx, r ->
        if (r.role == "user" && r.text.isNotBlank()) idx to r.text.replace('\n', ' ').trim() else null
    }
    if (userTurns.isEmpty()) {
        notice("В беседе пока нет ваших сообщений")
        return
    }
    val p = activePalette()
    val sheet = BottomSheetDialog(this)
    val panel = column().apply { setPadding(dp(16), dp(10), dp(16), dp(20)) }
    val handle = View(this).apply { background = ThemeEngine.pillDrawable(this@showDialogueJump, p.muted); alpha = 0.45f }
    panel.addView(FrameLayout(this).apply { addView(handle, FrameLayout.LayoutParams(dp(36), dp(4), Gravity.CENTER)) }, lp(-1, dp(16)))
    panel.addView(TextView(this).apply {
        text = "Навигация по беседе (${userTurns.size})"
        textSize = 15f
        typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
        setTextColor(p.ink)
        setPadding(dp(8), dp(4), dp(8), dp(12))
    })
    val scroll = ScrollView(this)
    val listBox = column()
    userTurns.forEachIndexed { n, (pos, snippet) ->
        val item = TextView(this).apply {
            text = "${n + 1}. $snippet"
            textSize = 14f
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
            setTextColor(p.ink)
            setPadding(dp(12), dp(12), dp(12), dp(12))
            minHeight = dp(48)
            gravity = Gravity.CENTER_VERTICAL
            background = ThemeEngine.rippleCard(this@showDialogueJump, p, 12, elevated = true)
            MotionEngine.attachTactilePress(this, 0.98f)
            setOnClickListener {
                scrollToMessagePosition(pos)
                sheet.dismiss()
            }
        }
        listBox.addView(item, lp().apply { bottomMargin = dp(6) })
    }
    scroll.addView(listBox)
    panel.addView(scroll, lp())
    sheet.setContentView(panel)
    sheet.setOnShowListener {
        sheet.findViewById<FrameLayout>(com.google.android.material.R.id.design_bottom_sheet)
            ?.background = ThemeEngine.cardDrawable(this, p, 24, elevated = false)
        LiquidGlass.applyWindowGlassBlur(sheet.window, p, 22)
        MotionEngine.staggerChildren(listBox, stepMs = 18L, maxItems = 8)
    }
    sheet.show()
}

internal val STARTER_PROMPTS = listOf(
    "Спланировать" to "Составь пошаговый план запуска небольшого проекта на 2 недели",
    "Разобраться" to "Объясни простыми словами, как работает векторный поиск",
    "Написать код" to "Напиши чистую функцию парсинга CSV с тестами на Kotlin",
    "Проанализировать" to "Сравни плюсы и минусы монолита и микросервисов в таблице"
)
