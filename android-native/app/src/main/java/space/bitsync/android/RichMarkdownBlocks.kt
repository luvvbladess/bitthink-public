package space.bitsync.android

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TableLayout
import android.widget.TableRow
import android.widget.TextView
import androidx.core.graphics.ColorUtils
import io.noties.markwon.AbstractMarkwonPlugin
import io.noties.markwon.Markwon
import io.noties.markwon.MarkwonConfiguration
import io.noties.markwon.core.MarkwonTheme
import io.noties.markwon.ext.latex.JLatexMathPlugin
import io.noties.markwon.ext.strikethrough.StrikethroughPlugin
import io.noties.markwon.ext.tasklist.TaskListPlugin
import io.noties.markwon.inlineparser.MarkwonInlineParserPlugin

internal sealed class AnswerBlock {
    data class Text(val markdown: String) : AnswerBlock()
    data class Table(val headers: List<String>, val rows: List<List<String>>) : AnswerBlock()
    data class Code(val lang: String, val code: String) : AnswerBlock()
}

/**
 * Splits finalized assistant Markdown into clean editorial blocks:
 * prose (rendered via palette-aware Markwon with Stolzl headings + Inter body),
 * native horizontally-scrollable rounded Table cards, and sleek Code Block cards.
 */
internal object AnswerBlockParser {
    private val FENCE_START = Regex("^```([a-zA-Z0-9_+-]*)\\s*$")
    private val TABLE_SEP = Regex("^\\s*\\|?(?:\\s*:?-{2,}:?\\s*\\|)+\\s*:?-{0,}:?\\s*\\|?\\s*$")

    fun parse(markdown: String): List<AnswerBlock> {
        if (markdown.isBlank()) return emptyList()
        val lines = markdown.replace("\r\n", "\n").split('\n')
        val out = mutableListOf<AnswerBlock>()
        val textBuf = StringBuilder()
        var i = 0

        fun flushText() {
            val s = textBuf.toString().trim()
            if (s.isNotEmpty()) out.add(AnswerBlock.Text(s))
            textBuf.clear()
        }

        while (i < lines.size) {
            val line = lines[i]
            val fence = FENCE_START.matchEntire(line.trim())
            if (fence != null) {
                val lang = fence.groupValues[1].trim().lowercase().ifBlank { "text" }
                val codeBuf = StringBuilder()
                i++
                while (i < lines.size && !lines[i].trim().startsWith("```")) {
                    if (codeBuf.isNotEmpty()) codeBuf.append('\n')
                    codeBuf.append(lines[i])
                    i++
                }
                if (i < lines.size) i++ // skip closing ```
                flushText()
                val code = codeBuf.toString().trimEnd()
                if (code.isNotEmpty()) out.add(AnswerBlock.Code(lang, code))
                continue
            }

            // Detect GFM table: header line with '|' followed by separator line with '---'
            if (line.contains('|') && i + 1 < lines.size && lines[i + 1].contains('-') && TABLE_SEP.matches(lines[i + 1])) {
                val headers = splitCells(line)
                if (headers.isNotEmpty()) {
                    val tableRows = mutableListOf<List<String>>()
                    i += 2
                    while (i < lines.size && lines[i].contains('|') && lines[i].isNotBlank()) {
                        val cells = splitCells(lines[i])
                        if (cells.isNotEmpty()) tableRows.add(cells)
                        i++
                    }
                    flushText()
                    out.add(AnswerBlock.Table(headers, tableRows))
                    continue
                }
            }

            if (textBuf.isNotEmpty()) textBuf.append('\n')
            textBuf.append(line)
            i++
        }
        flushText()
        return out
    }

    private fun splitCells(line: String): List<String> =
        line.trim().removePrefix("|").removeSuffix("|").split('|').map { cleanCell(it.trim()) }

    private fun cleanCell(raw: String): String =
        raw.replace("**", "").replace("__", "").replace("`", "").trim()

    fun hasRichBlocks(blocks: List<AnswerBlock>): Boolean =
        blocks.any { it is AnswerBlock.Table || it is AnswerBlock.Code }
}

/** Palette-aware editorial Markwon: Stolzl headings, Inter body, accent blockquotes & bullets. */
internal fun MainActivity.buildPaletteMarkwon(p: PaletteColors): Markwon {
    val builder = Markwon.builder(this)
        .usePlugin(StrikethroughPlugin.create())
        .usePlugin(TaskListPlugin.create(this))
        .usePlugin(MarkwonInlineParserPlugin.create())
        .usePlugin(object : AbstractMarkwonPlugin() {
            override fun configureTheme(b: MarkwonTheme.Builder) {
                b.headingTextSizeMultipliers(floatArrayOf(1.36f, 1.20f, 1.10f, 1.03f, 1f, 1f))
                    .headingTypeface(Fonts.brandMedium(this@buildPaletteMarkwon))
                    .headingBreakHeight(0)
                    .linkColor(p.accent)
                    .isLinkUnderlined(false)
                    .blockQuoteWidth(dp(3))
                    .blockQuoteColor(ColorUtils.setAlphaComponent(p.accent, 185))
                    .blockMargin(dp(14))
                    .thematicBreakColor(p.stroke)
                    .thematicBreakHeight(maxOf(1, dp(1)))
                    .bulletWidth(dp(5))
                    .bulletListItemStrokeWidth(dp(1))
                    .listItemColor(p.accent)
                    .codeTextColor(p.ink)
                    .codeBackgroundColor(ColorUtils.setAlphaComponent(p.ink, if (p.isDark) 26 else 16))
                    .codeBlockBackgroundColor(if (p.isDark) 0xFF0E141B.toInt() else 0xFFF3F6FA.toInt())
                    .codeTextSize(dp(14))
            }

            override fun configureConfiguration(b: MarkwonConfiguration.Builder) {
                b.linkResolver { _, link ->
                    val result = ResultStore.forLink(link, "", cid)
                    if (result != null) openResult(result)
                    else if (link.startsWith("https://") || link.startsWith("http://")) {
                        runCatching { startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(link))) }
                    }
                }
            }
        })
    runCatching { builder.usePlugin(JLatexMathPlugin.create(dp(15).toFloat())) }
    return builder.build()
}

/** Renders mixed Text + Table Card + Code Card blocks cleanly inside an assistant reply. */
internal fun MainActivity.bindAnswerBlocks(container: LinearLayout, blocks: List<AnswerBlock>, markwon: Markwon) {
    container.removeAllViews()
    if (blocks.isEmpty()) {
        container.visibility = View.GONE
        return
    }
    container.visibility = View.VISIBLE
    val p = activePalette()

    blocks.forEachIndexed { index, block ->
        val topGap = if (index == 0) 0 else dp(12)
        when (block) {
            is AnswerBlock.Text -> {
                val tv = TextView(this).apply {
                    textSize = 15.75f
                    typeface = Fonts.body(this@bindAnswerBlocks)
                    setTextColor(p.ink)
                    setLinkTextColor(p.accent)
                    setLineSpacing(dp(4).toFloat(), 1.28f)
                    setTextIsSelectable(true)
                    linksClickable = true
                }
                markwon.setMarkdown(tv, block.markdown)
                container.addView(tv, lp().apply { topMargin = topGap })
            }

            is AnswerBlock.Table -> {
                val card = column().apply {
                    background = GradientDrawable().apply {
                        setColor(if (p.isGlass) ColorUtils.setAlphaComponent(p.paper, if (p.isDark) 210 else 235) else p.paper)
                        cornerRadius = dp(14).toFloat()
                        setStroke(maxOf(1, dp(1)), p.stroke)
                    }
                    clipToOutline = true
                }
                // Compact table toolbar with generous 40dp pill action button
                val bar = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
                    minimumHeight = dp(46)
                    setPadding(dp(14), dp(4), dp(8), dp(4))
                    setBackgroundColor(ColorUtils.setAlphaComponent(p.ink, if (p.isDark) 14 else 9))
                }
                bar.addView(TextView(this).apply {
                    text = "Таблица"; textSize = 12f; typeface = Fonts.bodySemiBold(this@bindAnswerBlocks)
                    setTextColor(p.muted)
                }, lp(0, -2).apply { weight = 1f })
                val copyTable = TextView(this).apply {
                    text = "Копировать"; textSize = 12f; typeface = Fonts.bodyMedium(this@bindAnswerBlocks)
                    setTextColor(p.accent); minHeight = dp(40); gravity = Gravity.CENTER
                    setPadding(dp(12), dp(8), dp(12), dp(8))
                    background = ThemeEngine.pillDrawable(this@bindAnswerBlocks, p.paper, p.stroke, 0.75f)
                    isClickable = true; isFocusable = true
                    MotionEngine.attachTactilePress(this, 0.94f)
                    setOnClickListener {
                        val tsv = (listOf(block.headers) + block.rows).joinToString("\n") { it.joinToString("\t") }
                        (getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager)
                            .setPrimaryClip(ClipData.newPlainText("Table", tsv))
                        Haptics.confirm(this)
                        text = "Скопировано ✓"
                        postDelayed({ text = "Копировать" }, 1400L)
                    }
                }
                bar.addView(copyTable)
                card.addView(bar, lp())

                val hs = HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false }
                val table = TableLayout(this)
                fun cell(text: String, isHeader: Boolean) = TextView(this).apply {
                    this.text = text
                    textSize = if (isHeader) 12.5f else 13.5f
                    typeface = if (isHeader) Fonts.bodySemiBold(this@bindAnswerBlocks) else Fonts.body(this@bindAnswerBlocks)
                    setTextColor(if (isHeader) p.secondary else p.ink)
                    setPadding(dp(14), dp(10), dp(14), dp(10))
                    maxWidth = dp(220)
                    ellipsize = TextUtils.TruncateAt.END
                    setLineSpacing(dp(1).toFloat(), 1.2f)
                    setTextIsSelectable(true)
                }

                // Header row
                val hdrRow = TableRow(this).apply {
                    setBackgroundColor(ColorUtils.setAlphaComponent(p.ink, if (p.isDark) 10 else 6))
                }
                block.headers.forEach { hdrRow.addView(cell(it, true)) }
                table.addView(hdrRow)

                // Hairline divider helper
                fun hairline() = View(this).apply {
                    setBackgroundColor(ColorUtils.setAlphaComponent(p.ink, if (p.isDark) 24 else 16))
                }
                table.addView(hairline(), TableLayout.LayoutParams(-1, maxOf(1, dp(1))))

                block.rows.forEachIndexed { rIdx, rowCells ->
                    val tr = TableRow(this)
                    if (rIdx % 2 == 1) tr.setBackgroundColor(ColorUtils.setAlphaComponent(p.ink, if (p.isDark) 8 else 5))
                    val cols = maxOf(block.headers.size, rowCells.size)
                    for (cIdx in 0 until cols) {
                        tr.addView(cell(rowCells.getOrElse(cIdx) { "" }, false))
                    }
                    table.addView(tr)
                    if (rIdx < block.rows.lastIndex) {
                        table.addView(hairline(), TableLayout.LayoutParams(-1, maxOf(1, dp(1))))
                    }
                }
                hs.addView(table)
                card.addView(hs, lp())
                container.addView(card, lp().apply { topMargin = topGap })
            }

            is AnswerBlock.Code -> {
                val codeBg = if (p.isDark) 0xFF0D131A.toInt() else 0xFFF3F6FA.toInt()
                val headerBg = if (p.isDark) 0xFF151E28.toInt() else 0xFFE9EEF4.toInt()
                val card = column().apply {
                    background = GradientDrawable().apply {
                        setColor(codeBg); cornerRadius = dp(14).toFloat()
                        setStroke(maxOf(1, dp(1)), p.stroke)
                    }
                    clipToOutline = true
                }
                val bar = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
                    minimumHeight = dp(46)
                    setPadding(dp(14), dp(4), dp(8), dp(4))
                    setBackgroundColor(headerBg)
                }
                bar.addView(TextView(this).apply {
                    text = block.lang; textSize = 12f; typeface = Fonts.bodyMedium(this@bindAnswerBlocks)
                    setTextColor(p.muted)
                }, lp(0, -2).apply { weight = 1f })
                val pillFill = if (p.isDark) 0xFF1F2B38.toInt() else 0xFFFFFFFF.toInt()
                val pillStroke = if (p.isDark) 0xFF2D3E50.toInt() else 0xFFD0D7DE.toInt()
                if (block.lang in setOf("mermaid", "svg", "html", "htm")) {
                    bar.addView(TextView(this).apply {
                        text = "На холст"; textSize = 12f; typeface = Fonts.bodyMedium(this@bindAnswerBlocks)
                        setTextColor(p.accent); minHeight = dp(40); gravity = Gravity.CENTER
                        setPadding(dp(12), dp(8), dp(12), dp(8))
                        background = ThemeEngine.pillDrawable(this@bindAnswerBlocks, pillFill, pillStroke, 0.75f)
                        isClickable = true; isFocusable = true
                        MotionEngine.attachTactilePress(this, 0.94f)
                        setOnClickListener { Haptics.tap(this); openSnippetOnCanvas(CodeSnippet(block.lang, block.code)) }
                    }, lp(-2, -2).apply { marginEnd = dp(6) })
                }
                bar.addView(TextView(this).apply {
                    text = "Копировать"; textSize = 12f; typeface = Fonts.bodyMedium(this@bindAnswerBlocks)
                    setTextColor(p.secondary); minHeight = dp(40); gravity = Gravity.CENTER
                    setPadding(dp(12), dp(8), dp(12), dp(8))
                    background = ThemeEngine.pillDrawable(this@bindAnswerBlocks, pillFill, pillStroke, 0.75f)
                    isClickable = true; isFocusable = true
                    MotionEngine.attachTactilePress(this, 0.94f)
                    setOnClickListener {
                        (getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager)
                            .setPrimaryClip(ClipData.newPlainText("Code", block.code))
                        Haptics.confirm(this)
                        text = "Скопировано ✓"; setTextColor(p.accent)
                        postDelayed({ text = "Копировать"; setTextColor(p.secondary) }, 1400L)
                    }
                })
                card.addView(bar, lp())
                val hs = HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false }
                hs.addView(TextView(this).apply {
                    text = block.code; textSize = 13f; typeface = Typeface.MONOSPACE
                    setTextColor(if (p.isDark) 0xFFE6EDF3.toInt() else 0xFF1F2328.toInt())
                    setPadding(dp(14), dp(12), dp(14), dp(12))
                    setLineSpacing(dp(2).toFloat(), 1.32f)
                    setTextIsSelectable(true)
                })
                card.addView(hs, lp())
                container.addView(card, lp().apply { topMargin = topGap })
            }
        }
    }
}
