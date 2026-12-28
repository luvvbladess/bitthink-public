package space.bitsync.android

import android.graphics.Typeface
import android.view.Gravity
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.google.android.material.progressindicator.LinearProgressIndicator
import org.json.JSONArray
import org.json.JSONObject

internal fun MainActivity.showBilling() {
    featurePage("Тариф и лимиты")
    val p = activePalette()
    val scroll = ScrollView(this)
    val box = column().apply { setPadding(dp(20), dp(12), dp(20), dp(28)) }
    repeat(3) { box.addView(ShimmerBarView(this, 14f), lp(-1, dp(88)).apply { bottomMargin = dp(12) }) }
    scroll.addView(box)
    content.addView(scroll, lp(-1, 0).apply { weight = 1f })

    background {
        try {
            val sub = JSONObject(api.api("/billing/subscription"))
            val plansRes = runCatching { JSONObject(api.api("/billing/plans")) }.getOrDefault(JSONObject())
            val plans = plansRes.optJSONArray("plans") ?: JSONArray()
            ui {
                box.removeAllViews()
                val tierName = sub.optString("name").ifBlank { sub.optString("tier", "Бесплатный") }
                val hero = column().apply {
                    setPadding(dp(18), dp(16), dp(18), dp(16))
                    background = ThemeEngine.cardDrawable(this@showBilling, p, 16, selected = true)
                }
                hero.addView(TextView(this@showBilling).apply { text = "Текущий тариф"; textSize = 12f; setTextColor(p.secondary) })
                hero.addView(TextView(this@showBilling).apply { text = tierName; textSize = 22f; setTextColor(p.ink); typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL) }, lp().apply { topMargin = dp(2) })
                if (sub.optBoolean("unlimited", false)) {
                    hero.addView(TextView(this@showBilling).apply { text = "Безлимитный доступ"; textSize = 13f; setTextColor(p.accent) }, lp().apply { topMargin = dp(4) })
                    sub.optJSONObject("spend")?.let { spend ->
                        val dayUsd = spend.optJSONObject("day")?.optDouble("usd", 0.0) ?: 0.0
                        val monthUsd = spend.optJSONObject("month")?.optDouble("usd", 0.0) ?: 0.0
                        hero.addView(TextView(this@showBilling).apply {
                            text = String.format("Расход: $%.2f сегодня · $%.2f за месяц", dayUsd, monthUsd)
                            textSize = 13f; setTextColor(p.ink)
                        }, lp().apply { topMargin = dp(6) })
                    }
                }
                box.addView(hero, lp().apply { bottomMargin = dp(16) })

                fun meter(title: String, used: Long, limit: Long, resetsAt: Long = 0L) {
                    if (limit <= 0L) return
                    val pct = ((used.toDouble() / limit.toDouble()) * 100.0).toInt().coerceIn(0, 100)
                    val card = column().apply {
                        setPadding(dp(14), dp(12), dp(14), dp(12))
                        background = ThemeEngine.cardDrawable(this@showBilling, p, 14)
                    }
                    val row = LinearLayout(this@showBilling).apply { gravity = Gravity.CENTER_VERTICAL }
                    row.addView(TextView(this@showBilling).apply { text = title; textSize = 14f; setTextColor(p.ink); typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL) }, lp(0, -2).apply { weight = 1f })
                    row.addView(TextView(this@showBilling).apply { text = "$pct%"; textSize = 13f; setTextColor(if (pct > 85) p.warning else p.accent) })
                    card.addView(row)
                    card.addView(LinearProgressIndicator(this@showBilling).apply {
                        isIndeterminate = false; max = 100; progress = pct
                        setIndicatorColor(if (pct > 85) p.warning else p.accent)
                        trackColor = p.surface
                    }, lp(-1, dp(6)).apply { topMargin = dp(8); bottomMargin = dp(6) })
                    val resetStr = if (resetsAt > System.currentTimeMillis() / 1000L) {
                        val mins = ((resetsAt - System.currentTimeMillis() / 1000L) / 60L).coerceAtLeast(1L)
                        if (mins >= 1440) " · сброс через ${mins / 1440} дн."
                        else if (mins >= 60) " · сброс через ${mins / 60} ч."
                        else " · сброс через $mins мин."
                    } else ""
                    card.addView(TextView(this@showBilling).apply { text = "$used из $limit$resetStr"; textSize = 12f; setTextColor(p.secondary) })
                    box.addView(card, lp().apply { bottomMargin = dp(10) })
                }

                sub.optJSONObject("free_daily")?.let { free ->
                    meter("Ответы сегодня", free.optLong("replies"), free.optLong("replies_limit"), free.optLong("resets_at"))
                    meter("Веб-поиск сегодня", free.optLong("searches"), free.optLong("searches_limit"), free.optLong("resets_at"))
                }

                val windows = sub.optJSONObject("windows")
                val family = windows?.optJSONObject("shared") ?: windows?.optJSONObject("chat")
                family?.optJSONObject("session")?.takeIf { it.optBoolean("active", false) || it.optLong("limit") > 0 }?.let {
                    meter("Окно 5 часов", it.optLong("used"), it.optLong("limit"), it.optLong("resets_at"))
                }
                family?.optJSONObject("week")?.takeIf { it.optLong("limit") > 0 }?.let {
                    meter("Лимит недели", it.optLong("used"), it.optLong("limit"), it.optLong("resets_at"))
                }
                family?.optJSONObject("month")?.takeIf { it.optLong("limit") > 0 }?.let {
                    meter("Лимит месяца", it.optLong("used"), it.optLong("limit"), it.optLong("resets_at"))
                }
                sub.optJSONObject("images")?.takeIf { it.optLong("limit") > 0 }?.let {
                    meter("Изображения", it.optLong("used"), it.optLong("limit"))
                }

                if (plans.length() > 0) {
                    box.addView(TextView(this@showBilling).apply {
                        text = "Доступные тарифы"; textSize = 13f; setTextColor(p.muted)
                        typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL); setPadding(dp(4), dp(14), dp(4), dp(8))
                    })
                    for (i in 0 until plans.length()) {
                        val plan = plans.getJSONObject(i)
                        val card = column().apply {
                            setPadding(dp(16), dp(14), dp(16), dp(14))
                            background = ThemeEngine.cardDrawable(this@showBilling, p, 14)
                        }
                        val header = LinearLayout(this@showBilling).apply { gravity = Gravity.CENTER_VERTICAL }
                        header.addView(TextView(this@showBilling).apply { text = plan.optString("name"); textSize = 16f; setTextColor(p.ink); typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL) }, lp(0, -2).apply { weight = 1f })
                        val rub = plan.optInt("price_rub", 0)
                        header.addView(TextView(this@showBilling).apply { text = if (rub > 0) "$rub ₽ / мес" else "Бесплатно"; textSize = 14f; setTextColor(p.accent); typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL) })
                        card.addView(header)
                        val desc = plan.optString("description")
                        if (desc.isNotBlank()) card.addView(TextView(this@showBilling).apply { text = desc; textSize = 13f; setTextColor(p.secondary) }, lp().apply { topMargin = dp(4) })
                        val feats = plan.optJSONArray("features")
                        if (feats != null) {
                            val list = (0 until minOf(feats.length(), 5)).joinToString("\n") { "• ${feats.optString(it)}" }
                            if (list.isNotBlank()) card.addView(TextView(this@showBilling).apply { text = list; textSize = 12f; setTextColor(p.ink) }, lp().apply { topMargin = dp(8) })
                        }
                        box.addView(card, lp().apply { bottomMargin = dp(10) })
                    }
                }
                MotionEngine.staggerChildren(box, stepMs = 22L)
            }
        } catch (e: Exception) {
            ui { box.removeAllViews(); box.addView(body(e.message ?: "Не удалось загрузить тариф и лимиты")) }
        }
    }
}
