package space.bitsync.android

import android.graphics.Color
import android.graphics.Outline
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewOutlineProvider
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.graphics.ColorUtils
import com.google.android.material.dialog.MaterialAlertDialogBuilder

/** Modern Theme Studio with mini live-app preview, unified 3-segment switch, and 2-column palette grid. */
internal fun MainActivity.showAppearance() {
    featurePage("Внешний вид")
    val p = activePalette()
    val scroll = ScrollView(this)
    val form = column().apply { setPadding(dp(18), dp(8), dp(18), dp(28)) }

    fun sectionLabel(text: String) = TextView(this).apply {
        this.text = text; textSize = 13f; typeface = Fonts.bodySemiBold(this@showAppearance)
        setTextColor(p.muted); setPadding(dp(4), dp(18), dp(4), dp(10))
    }

    // 1. Live Mini-App Preview Card
    val previewFrame = column().apply {
        setPadding(dp(14), dp(14), dp(14), dp(14))
        background = if (p.isGlass) LiquidWallpaperDrawable(p.isDark)
        else GradientDrawable().apply {
            setColor(p.bg); cornerRadius = dp(20).toFloat()
            setStroke(maxOf(1, dp(1)), p.stroke)
        }
        clipToOutline = true
        outlineProvider = object : ViewOutlineProvider() {
            override fun getOutline(view: View, outline: Outline) {
                outline.setRoundRect(0, 0, view.width, view.height, dp(20).toFloat())
            }
        }
    }
    // Mini header pill
    val miniBar = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(4), dp(4), dp(4), dp(4))
        background = ThemeEngine.glassPill(this@showAppearance, p, 999f)
    }
    miniBar.addView(TextView(this).apply {
        text = "Чат"; textSize = 11f; typeface = Fonts.bodySemiBold(this@showAppearance)
        setTextColor(p.ink); gravity = Gravity.CENTER; setPadding(dp(12), dp(4), dp(12), dp(4))
        background = ThemeEngine.glassThumb(this@showAppearance, p)
    })
    miniBar.addView(TextView(this).apply {
        text = "Оркестратор"; textSize = 11f; typeface = Fonts.bodyMedium(this@showAppearance)
        setTextColor(p.muted); gravity = Gravity.CENTER; setPadding(dp(10), dp(4), dp(12), dp(4))
    })
    previewFrame.addView(miniBar, lp(-2, -2).apply { gravity = Gravity.CENTER_HORIZONTAL; bottomMargin = dp(12) })

    // Mini user bubble
    previewFrame.addView(TextView(this).apply {
        text = "Сравни 2 подхода"
        textSize = 13f; typeface = Fonts.body(this@showAppearance); setTextColor(p.ink)
        setPadding(dp(12), dp(8), dp(12), dp(8))
        background = ThemeEngine.glassBubble(this@showAppearance, p, 16f)
    }, lp(-2, -2).apply { gravity = Gravity.END; bottomMargin = dp(10) })

    // Mini assistant reply
    previewFrame.addView(TextView(this).apply {
        text = "Подготовил короткое сравнение и вывод."
        textSize = 13f; typeface = Fonts.body(this@showAppearance); setTextColor(p.ink)
    }, lp().apply { bottomMargin = dp(12) })

    // Mini floating composer
    val miniComposer = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(12), dp(7), dp(7), dp(7))
        background = ThemeEngine.glassPill(this@showAppearance, p, 999f)
    }
    miniComposer.addView(TextView(this).apply {
        text = "Спросите что угодно…"; textSize = 12f; typeface = Fonts.body(this@showAppearance); setTextColor(p.muted)
    }, lp(0, -2).apply { weight = 1f })
    miniComposer.addView(View(this).apply {
        background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(p.accent) }
    }, lp(dp(24), dp(24)))
    previewFrame.addView(miniComposer, lp())
    form.addView(previewFrame, lp().apply { topMargin = dp(6) })

    // 2. Unified 3-Segment Theme Switch
    form.addView(sectionLabel("Тема оформления"))
    val currentMode = ThemeEngine.themeMode(this)
    val track = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL; setPadding(dp(4), dp(4), dp(4), dp(4))
        background = ThemeEngine.pillDrawable(this@showAppearance, p.surface, p.stroke, 0.75f)
    }
    ThemeMode.entries.forEach { mode ->
        val selected = mode == currentMode
        track.addView(TextView(this).apply {
            text = mode.label; textSize = 13.5f
            typeface = if (selected) Fonts.bodySemiBold(this@showAppearance) else Fonts.bodyMedium(this@showAppearance)
            gravity = Gravity.CENTER; minHeight = dp(48)
            setTextColor(if (selected) p.ink else p.muted)
            background = if (selected) ThemeEngine.glassThumb(this@showAppearance, p) else null
            isClickable = true; isFocusable = true
            contentDescription = "${mode.label}${if (selected) ". Выбрана" else ""}"
            MotionEngine.attachTactilePress(this, 0.96f)
            setOnClickListener {
                if (mode != ThemeEngine.themeMode(this@showAppearance)) {
                    ThemeEngine.setThemeMode(this@showAppearance, mode)
                    MotionEngine.crossfadePalette(host) { refreshAppearanceUi(); showAppearance() }
                }
            }
        }, LinearLayout.LayoutParams(0, dp(48), 1f))
    }
    form.addView(track, lp())

    // 3. 2-Column Visual Palette Grid
    form.addView(sectionLabel("Цветовая палитра"))
    val currentPalette = ThemeEngine.paletteId(this)
    val dark = ThemeEngine.isDark(this)
    PaletteId.entries.chunked(2).forEach { pair ->
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        pair.forEachIndexed { idx, pid ->
            val colors = ThemeEngine.colors(pid, dark)
            val selected = pid == currentPalette
            val card = column().apply {
                setPadding(dp(10), dp(10), dp(10), dp(12))
                background = ThemeEngine.rippleCard(this@showAppearance, p, 16, elevated = false, selected = selected)
                isClickable = true; isFocusable = true
                contentDescription = "${pid.label}${if (selected) ". Выбрана" else ""}"
                MotionEngine.attachTactilePress(this, 0.96f)
                setOnClickListener {
                    if (pid != ThemeEngine.paletteId(this@showAppearance)) {
                        ThemeEngine.setPalette(this@showAppearance, pid)
                        MotionEngine.crossfadePalette(host) { refreshAppearanceUi(); showAppearance() }
                    }
                }
            }
            // Mini visual swatch scene
            val scene = FrameLayout(this).apply {
                background = if (pid == PaletteId.LIQUID) LiquidWallpaperDrawable(dark)
                else GradientDrawable().apply {
                    setColor(colors.bg); cornerRadius = dp(11).toFloat()
                    setStroke(maxOf(1, dp(1)), ColorUtils.setAlphaComponent(colors.ink, 24))
                }
                clipToOutline = true
                outlineProvider = object : ViewOutlineProvider() {
                    override fun getOutline(view: View, outline: Outline) {
                        outline.setRoundRect(0, 0, view.width, view.height, dp(11).toFloat())
                    }
                }
            }
            // Fake mini bubble + accent dot inside swatch
            scene.addView(View(this).apply {
                background = GradientDrawable().apply { setColor(colors.paper); cornerRadius = dp(6).toFloat() }
            }, FrameLayout.LayoutParams(dp(44), dp(12), Gravity.TOP or Gravity.END).apply { topMargin = dp(10); marginEnd = dp(8) })
            scene.addView(View(this).apply {
                background = GradientDrawable().apply { setColor(colors.surface); cornerRadius = dp(6).toFloat() }
            }, FrameLayout.LayoutParams(dp(64), dp(10), Gravity.BOTTOM or Gravity.START).apply { bottomMargin = dp(10); marginStart = dp(8) })
            scene.addView(View(this).apply {
                background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(colors.accent) }
            }, FrameLayout.LayoutParams(dp(18), dp(18), Gravity.BOTTOM or Gravity.END).apply { bottomMargin = dp(8); marginEnd = dp(8) })
            card.addView(scene, lp(-1, dp(58)).apply { bottomMargin = dp(8) })

            val footer = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
            footer.addView(TextView(this).apply {
                text = pid.label; textSize = 13.5f
                typeface = if (selected) Fonts.bodySemiBold(this@showAppearance) else Fonts.bodyMedium(this@showAppearance)
                setTextColor(p.ink)
            }, lp(0, -2).apply { weight = 1f })
            if (selected) footer.addView(ImageView(this).apply {
                setImageResource(R.drawable.ic_mode_check)
                imageTintList = android.content.res.ColorStateList.valueOf(p.accent)
            }, lp(dp(16), dp(16)))
            card.addView(footer, lp())

            row.addView(card, LinearLayout.LayoutParams(0, -2, 1f).apply {
                marginEnd = if (idx == 0 && pair.size == 2) dp(10) else 0
            })
        }
        if (pair.size == 1) row.addView(View(this), LinearLayout.LayoutParams(0, 1, 1f).apply { marginStart = dp(10) })
        form.addView(row, lp().apply { bottomMargin = dp(10) })
    }

    scroll.addView(form)
    content.addView(scroll, lp(-1, 0).apply { weight = 1f })
    MotionEngine.staggerChildren(form, stepMs = 18L, maxItems = 8)
}

internal fun MainActivity.refreshAppearanceUi() {
    val p = activePalette()
    host.background = ThemeEngine.bgDrawable(p)
    drawerPanel.background = ThemeEngine.glassSidebar(this, p)
    ThemeEngine.applySystemBars(this, p)
}
