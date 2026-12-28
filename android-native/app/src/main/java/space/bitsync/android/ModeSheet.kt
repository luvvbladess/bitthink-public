package space.bitsync.android

import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.graphics.ColorUtils
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.google.android.material.bottomsheet.BottomSheetBehavior
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.google.android.material.materialswitch.MaterialSwitch
import org.json.JSONObject

internal data class AnswerMode(val id: String, val name: String, val description: String, val icon: Int, val enabled: Boolean)

internal fun isOrchestratorMode(selected: String?): Boolean =
    selected in setOf("director", "scientist", "turbo-smart", "docgen")

internal fun orchestratorProfileLabel(selected: String?): String = when (selected) {
    "scientist" -> "Наука"
    "turbo-smart" -> "Код"
    "docgen" -> "Документы"
    else -> "Общий"
}

/**
 * Exact 1:1 match to web Answer Settings popover/sheet:
 * - Chat mode: ONLY "Настройки ответа" (Глубокие размышления switch + Качество картинок 3-segment pill).
 * - Orchestrator mode: "Профиль Оркестратора" (Общий, Наука, Код, Документы) -> "Настройки ответа" (Качество картинок + "← К списку режимов").
 */
internal fun MainActivity.showModeSheet(data: JSONObject) {
    val p = activePalette()
    val raw = data.optString("selected", "auto")
    val selected = if (raw == "search" || raw == "gpt-6-astra" || raw == "kimi-k2.6") "auto" else raw
    val inOrchestrator = isOrchestratorMode(selected)
    val catalog = data.optJSONArray("models")
    fun allowed(id: String): Boolean = catalog?.let { array ->
        (0 until array.length()).any { array.getJSONObject(it).optString("id") == id && array.getJSONObject(it).optBoolean("available") }
    } ?: false

    val sheet = BottomSheetDialog(this)
    val panel = column().apply { setPadding(dp(20), dp(10), dp(20), dp(22)) }
    val handle = View(this).apply {
        background = GradientDrawable().apply { setColor(p.muted); cornerRadius = dp(4).toFloat() }
        alpha = 0.42f
    }
    panel.addView(FrameLayout(this).apply { addView(handle, FrameLayout.LayoutParams(dp(38), dp(4), Gravity.CENTER)) }, lp(-1, dp(16)))

    val header = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
    val headerTitle = TextView(this).apply {
        textSize = 15f; typeface = Fonts.bodySemiBold(this@showModeSheet)
        setTextColor(p.secondary)
    }
    header.addView(headerTitle, lp(0, -2).apply { weight = 1f; marginStart = dp(2) })
    header.addView(ImageView(this).apply {
        setImageResource(R.drawable.ic_mode_close); imageTintList = ColorStateList.valueOf(p.secondary)
        setPadding(dp(12), dp(12), dp(12), dp(12))
        contentDescription = "Закрыть"; isFocusable = true; isClickable = true
        val mask = GradientDrawable().apply { setColor(Color.WHITE); cornerRadius = dp(999).toFloat() }
        background = RippleDrawable(ColorStateList.valueOf(p.ripple), null, mask)
        setOnClickListener { sheet.dismiss() }
    }, lp(dp(48), dp(48)))
    panel.addView(header, lp().apply { bottomMargin = dp(8) })

    val body = column()
    panel.addView(body, lp())

    var reasoningEffort = data.optString("reasoningEffort", "none")
    var imageQuality = data.optString("imageQuality", "high").ifBlank { "high" }
    var showOrchSettings = false
    var saving = false

    fun divider() = View(this).apply {
        setBackgroundColor(ColorUtils.setAlphaComponent(p.ink, if (p.isDark) 24 else 18))
    }

    fun buildImageQualitySection() {
        val labelRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(2), dp(6), dp(2), dp(10))
        }
        labelRow.addView(ImageView(this).apply {
            setImageResource(R.drawable.ic_image)
            imageTintList = ColorStateList.valueOf(p.secondary)
        }, lp(dp(18), dp(18)).apply { marginEnd = dp(8) })
        labelRow.addView(TextView(this).apply {
            text = "Качество картинок"; textSize = 14f
            typeface = Fonts.bodySemiBold(this@showModeSheet); setTextColor(p.secondary)
        })
        body.addView(labelRow, lp())

        val options = listOf(
            "low" to "Быстро",
            "medium" to "Стандарт",
            "high" to "Высокое"
        )
        val captions = mapOf(
            "low" to "Быстрая генерация, базовые детали",
            "medium" to "Баланс качества и скорости",
            "high" to "Максимум деталей, генерация дольше"
        )
        val track = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL; setPadding(dp(3), dp(3), dp(3), dp(3))
            background = GradientDrawable().apply {
                setColor(p.surface); cornerRadius = dp(14).toFloat()
                setStroke(maxOf(1, dp(1)), p.stroke)
            }
        }
        val captionView = TextView(this).apply {
            text = captions[imageQuality] ?: captions["high"]
            textSize = 13f; typeface = Fonts.body(this@showModeSheet)
            setTextColor(p.muted); setPadding(dp(4), dp(10), dp(4), dp(2))
        }
        lateinit var renderSegments: () -> Unit
        renderSegments = {
            track.removeAllViews()
            options.forEach { (id, label) ->
                val active = id == imageQuality
                val seg = TextView(this).apply {
                    text = label; textSize = 14f
                    typeface = if (active) Fonts.bodySemiBold(this@showModeSheet) else Fonts.bodyMedium(this@showModeSheet)
                    gravity = Gravity.CENTER; minHeight = dp(48)
                    setTextColor(if (active) p.ink else p.secondary)
                    background = if (active) GradientDrawable().apply {
                        setColor(p.paper); cornerRadius = dp(11).toFloat()
                        setStroke(maxOf(1, dp(1)), ColorUtils.setAlphaComponent(p.accent, 110))
                    } else null
                    isClickable = true; isFocusable = true
                    MotionEngine.attachTactilePress(this, 0.96f)
                    setOnClickListener {
                        if (active || saving) return@setOnClickListener
                        saving = true
                        background {
                            try {
                                val res = JSONObject(api.api("/models/image-quality", JSONObject().put("quality", id)))
                                ui {
                                    imageQuality = res.optString("quality", id)
                                    captionView.text = captions[imageQuality] ?: captions["high"]
                                    renderSegments()
                                }
                            } finally { ui { saving = false } }
                        }
                    }
                }
                track.addView(seg, LinearLayout.LayoutParams(0, dp(48), 1f))
            }
        }
        renderSegments()
        body.addView(track, lp())
        body.addView(captionView, lp())
    }

    lateinit var rebuild: () -> Unit
    rebuild = {
        body.removeAllViews()
        if (!inOrchestrator) {
            // SCREENSHOT 1: Chat mode — ONLY "Настройки ответа" (Глубокие размышления + Качество картинок)
            headerTitle.text = "Настройки ответа"
            val reasoningRow = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
                minimumHeight = dp(52)
                setPadding(dp(8), dp(8), dp(4), dp(8))
                isClickable = true; isFocusable = true
                val mask = GradientDrawable().apply { setColor(Color.WHITE); cornerRadius = dp(14).toFloat() }
                background = RippleDrawable(ColorStateList.valueOf(p.ripple), null, mask)
            }
            reasoningRow.addView(ImageView(this).apply {
                setImageResource(R.drawable.ic_spark)
                imageTintList = ColorStateList.valueOf(p.accent)
            }, lp(dp(20), dp(20)).apply { marginEnd = dp(10) })
            reasoningRow.addView(TextView(this).apply {
                text = "Глубокие размышления"; textSize = 15.5f
                typeface = Fonts.bodySemiBold(this@showModeSheet); setTextColor(p.ink)
            }, lp(0, -2).apply { weight = 1f })
            val isOn = reasoningEffort != "none" && reasoningEffort.isNotBlank()
            val sw = MaterialSwitch(this).apply {
                isChecked = isOn
                thumbTintList = ColorStateList.valueOf(Color.WHITE)
                trackTintList = ColorStateList(
                    arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()),
                    intArrayOf(p.accent, ColorUtils.setAlphaComponent(p.ink, 45))
                )
                setOnCheckedChangeListener { _, checked ->
                    val target = if (checked) "high" else "none"
                    background {
                        runCatching {
                            val res = JSONObject(api.api("/models/reasoning", JSONObject().put("effort", target)))
                            ui { reasoningEffort = res.optString("effort", target) }
                        }.onFailure {
                            ui { isChecked = !checked; notice("Не удалось сохранить настройку") }
                        }
                    }
                }
            }
            reasoningRow.setOnClickListener { Haptics.tick(it); sw.isChecked = !sw.isChecked }
            reasoningRow.addView(sw)
            body.addView(reasoningRow, lp())
            body.addView(divider(), lp(-1, maxOf(1, dp(1))).apply { topMargin = dp(4); bottomMargin = dp(12) })
            buildImageQualitySection()
        } else if (!showOrchSettings) {
            // SCREENSHOT 2: Orchestrator mode — "Профиль Оркестратора"
            headerTitle.text = "Профиль Оркестратора"
            val computerOk = data.optBoolean("computerAvailable", allowed("director"))
            val profiles = mutableListOf(
                AnswerMode("director", "Общий", "Файлы, документы и задачи в несколько шагов", R.drawable.ic_mode_desktop, computerOk),
                AnswerMode("scientist", "Наука", "Научные источники, инженерия и расчёты", R.drawable.ic_mode_research, computerOk || allowed("scientist")),
                AnswerMode("turbo-smart", "Код", "Разработка, отладка и проверка кода", R.drawable.ic_code, computerOk || allowed("turbo-smart"))
            )
            if (data.optBoolean("docgenAvailable") || selected == "docgen") {
                profiles.add(AnswerMode("docgen", "Документы", "Сборка Word-документов по материалам", R.drawable.ic_mode_document, data.optBoolean("docgenAvailable") || selected == "docgen"))
            }
            profiles.forEach { mode ->
                val chosen = mode.id == selected
                val row = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
                    minimumHeight = dp(60); setPadding(dp(12), dp(10), dp(12), dp(10))
                    isClickable = mode.enabled; isFocusable = true
                    background = ThemeEngine.rippleCard(this@showModeSheet, p, 16, elevated = false, selected = chosen)
                    alpha = if (mode.enabled) 1f else 0.55f
                    MotionEngine.attachTactilePress(this, 0.98f)
                }
                val iconBox = FrameLayout(this).apply {
                    background = GradientDrawable().apply {
                        setColor(if (chosen) p.accent else p.surface); cornerRadius = dp(12).toFloat()
                    }
                }
                iconBox.addView(ImageView(this).apply {
                    setImageResource(mode.icon)
                    imageTintList = ColorStateList.valueOf(if (chosen) p.onAccent else p.accent)
                }, FrameLayout.LayoutParams(dp(19), dp(19), Gravity.CENTER))
                row.addView(iconBox, lp(dp(38), dp(38)))
                val copy = column()
                copy.addView(TextView(this).apply {
                    text = mode.name; textSize = 15f; typeface = Fonts.bodySemiBold(this@showModeSheet); setTextColor(p.ink)
                })
                copy.addView(TextView(this).apply {
                    text = mode.description; textSize = 12.5f; typeface = Fonts.body(this@showModeSheet)
                    setTextColor(p.secondary); maxLines = 2; ellipsize = TextUtils.TruncateAt.END
                }, lp().apply { topMargin = dp(2) })
                row.addView(copy, lp(0, -2).apply { weight = 1f; marginStart = dp(12); marginEnd = dp(8) })
                if (chosen) row.addView(ImageView(this).apply {
                    setImageResource(R.drawable.ic_mode_check); imageTintList = ColorStateList.valueOf(p.accent)
                }, lp(dp(18), dp(18)))
                row.setOnClickListener {
                    if (!mode.enabled || saving) return@setOnClickListener
                    if (chosen) { sheet.dismiss(); return@setOnClickListener }
                    saving = true; row.alpha = 0.65f
                    background {
                        try {
                            api.api("/models/select", JSONObject().put("model", mode.id))
                            ui {
                                selectedModel = mode.id; selectedModelName = mode.name
                                modeSwitch?.setSelected(true, notify = false)
                                syncComposerModeButton()
                                sheet.dismiss()
                            }
                        } finally { ui { saving = false; row.alpha = 1f } }
                    }
                }
                body.addView(row, lp().apply { bottomMargin = dp(8) })
            }
            body.addView(divider(), lp(-1, maxOf(1, dp(1))).apply { topMargin = dp(4); bottomMargin = dp(6) })
            val settingsRow = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
                minimumHeight = dp(48); setPadding(dp(8), dp(8), dp(8), dp(8))
                isClickable = true; isFocusable = true
                val mask = GradientDrawable().apply { setColor(Color.WHITE); cornerRadius = dp(12).toFloat() }
                background = RippleDrawable(ColorStateList.valueOf(p.ripple), null, mask)
                setOnClickListener { showOrchSettings = true; rebuild() }
            }
            settingsRow.addView(ImageView(this).apply {
                setImageResource(R.drawable.ic_spark); imageTintList = ColorStateList.valueOf(p.secondary)
            }, lp(dp(18), dp(18)).apply { marginEnd = dp(12) })
            settingsRow.addView(TextView(this).apply {
                text = "Настройки ответа"; textSize = 15f
                typeface = Fonts.bodySemiBold(this@showModeSheet); setTextColor(p.ink)
            })
            body.addView(settingsRow, lp())
        } else {
            // SCREENSHOT 3: Orchestrator sub-page — "Настройки ответа" + "← К списку режимов"
            headerTitle.text = "Настройки ответа"
            buildImageQualitySection()
            body.addView(divider(), lp(-1, maxOf(1, dp(1))).apply { topMargin = dp(20); bottomMargin = dp(12) })
            val backBtn = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
                minimumHeight = dp(48); setPadding(dp(14), dp(10), dp(14), dp(10))
                isClickable = true; isFocusable = true
                background = ThemeEngine.rippleCard(this@showModeSheet, p, 14, elevated = false)
                MotionEngine.attachTactilePress(this, 0.98f)
                setOnClickListener { showOrchSettings = false; rebuild() }
            }
            backBtn.addView(ImageView(this).apply {
                setImageResource(R.drawable.ic_back); imageTintList = ColorStateList.valueOf(p.secondary)
            }, lp(dp(18), dp(18)).apply { marginEnd = dp(10) })
            backBtn.addView(TextView(this).apply {
                text = "К списку режимов"; textSize = 14.5f
                typeface = Fonts.bodySemiBold(this@showModeSheet); setTextColor(p.ink)
            })
            body.addView(backBtn, lp())
        }
    }

    rebuild()
    sheet.setContentView(panel)
    sheet.setOnShowListener {
        val bottom = sheet.findViewById<FrameLayout>(com.google.android.material.R.id.design_bottom_sheet)!!
        bottom.background = ThemeEngine.cardDrawable(this, p, 26, elevated = false)
        LiquidGlass.applyWindowGlassBlur(sheet.window, p, 22)
        sheet.behavior.state = BottomSheetBehavior.STATE_EXPANDED
        sheet.behavior.skipCollapsed = true
        ViewCompat.setOnApplyWindowInsetsListener(panel) { _, insets ->
            val bar = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            panel.setPadding(dp(20), dp(10), dp(20), dp(20) + bar.bottom); insets
        }
        ViewCompat.requestApplyInsets(panel)
        MotionEngine.animateReveal(body, durationMs = 170L, offsetDp = 6f)
    }
    sheet.show()
}
