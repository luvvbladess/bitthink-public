package space.bitsync.android

import android.content.Intent
import android.graphics.Typeface
import android.net.Uri
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.google.android.material.materialswitch.MaterialSwitch
import org.json.JSONArray
import org.json.JSONObject

internal fun MainActivity.showTasks() {
    featurePage("Задачи")
    val p = activePalette()
    val scroll = ScrollView(this)
    val box = column().apply { setPadding(dp(20), dp(12), dp(20), dp(24)) }
    repeat(3) { box.addView(ShimmerBarView(this, 12f), lp(-1, dp(72)).apply { bottomMargin = dp(10) }) }
    scroll.addView(box)
    content.addView(scroll, lp(-1, 0).apply { weight = 1f })

    background {
        try {
            val activeRuns = JSONArray(api.api("/chat/activity"))
            val cloudTasks = runCatching { JSONArray(api.api("/computer/tasks")) }.getOrDefault(JSONArray())
            ui {
                box.removeAllViews()
                box.addView(TextView(this@showTasks).apply {
                    text = "Текущие генерации (${activeRuns.length()})"; textSize = 13f; setTextColor(p.muted)
                    typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL); setPadding(dp(4), dp(4), dp(4), dp(8))
                })
                if (activeRuns.length() == 0) box.addView(body("Нет активных генераций."), lp().apply { bottomMargin = dp(12) })
                for (i in 0 until activeRuns.length()) {
                    val run = activeRuns.getJSONObject(i)
                    val id = run.optString("id")
                    val targetCid = run.optString("conversation_id")
                    val card = column().apply {
                        setPadding(dp(14), dp(12), dp(14), dp(12))
                        background = ThemeEngine.cardDrawable(this@showTasks, p, 14)
                    }
                    val topRow = LinearLayout(this@showTasks).apply { gravity = Gravity.CENTER_VERTICAL }
                    topRow.addView(PulseDotView(this@showTasks, p.accent), lp(dp(14), dp(14)).apply { marginEnd = dp(8) })
                    topRow.addView(TextView(this@showTasks).apply { text = run.optString("status", "running"); textSize = 12f; setTextColor(p.accent); typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL) })
                    card.addView(topRow)
                    card.addView(TextView(this@showTasks).apply { text = run.optString("prompt").ifBlank { "Задача в беседе" }; textSize = 14f; setTextColor(p.ink); maxLines = 2 }, lp().apply { topMargin = dp(6) })
                    val btnRow = LinearLayout(this@showTasks).apply { orientation = LinearLayout.HORIZONTAL }
                    btnRow.addView(textButton("Открыть") { if (targetCid.isNotBlank()) selectConversation(targetCid, "Беседа") })
                    btnRow.addView(textButton("Остановить") {
                        background { api.api("/chat/activity/$id/stop", JSONObject()); ui { showTasks(); notice("Задача остановлена") } }
                    })
                    card.addView(btnRow)
                    box.addView(card, lp().apply { bottomMargin = dp(10) })
                }

                box.addView(TextView(this@showTasks).apply {
                    text = "Облачные задачи (${cloudTasks.length()})"; textSize = 13f; setTextColor(p.muted)
                    typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL); setPadding(dp(4), dp(14), dp(4), dp(8))
                })
                if (cloudTasks.length() == 0) box.addView(body("Нет фоновых задач Оркестратора."))
                for (i in 0 until cloudTasks.length()) {
                    val task = cloudTasks.getJSONObject(i)
                    val tid = task.optString("id")
                    val status = task.optString("status")
                    val enabled = task.optBoolean("enabled", false)
                    val targetCid = task.optString("conversation_id").takeIf { it.isNotBlank() && it != "null" }
                    val card = column().apply {
                        setPadding(dp(14), dp(12), dp(14), dp(12))
                        background = ThemeEngine.cardDrawable(this@showTasks, p, 14)
                    }
                    card.addView(TextView(this@showTasks).apply { text = task.optString("title").ifBlank { task.optString("prompt").take(80) }; textSize = 15f; setTextColor(p.ink); typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL) })
                    card.addView(TextView(this@showTasks).apply { text = "Статус: $status · запуск #${task.optInt("run_number", 1)}"; textSize = 12f; setTextColor(p.secondary) }, lp().apply { topMargin = dp(2) })
                    val btnRow = LinearLayout(this@showTasks).apply { orientation = LinearLayout.HORIZONTAL }
                    if (targetCid != null) btnRow.addView(textButton("Открыть") { selectConversation(targetCid, task.optString("title", "Задача")) })
                    if (enabled && status != "paused") btnRow.addView(textButton("Пауза") {
                        background { api.api("/computer/tasks/$tid/pause", JSONObject()); ui { showTasks() } }
                    })
                    else btnRow.addView(textButton("Продолжить") {
                        background { api.api("/computer/tasks/$tid/resume", JSONObject()); ui { showTasks() } }
                    })
                    btnRow.addView(textButton("Отмена") {
                        background { api.api("/computer/tasks/$tid/cancel", JSONObject()); ui { showTasks() } }
                    })
                    card.addView(btnRow)
                    box.addView(card, lp().apply { bottomMargin = dp(10) })
                }
                MotionEngine.staggerChildren(box, stepMs = 20L)
            }
        } catch (e: Exception) {
            ui { box.removeAllViews(); box.addView(body(e.message ?: "Не удалось загрузить задачи")) }
        }
    }
}

internal fun MainActivity.showEcosystemHub() {
    featurePage("Интеграции и навыки")
    val p = activePalette()
    val scroll = ScrollView(this)
    val box = column().apply { setPadding(dp(20), dp(16), dp(20), dp(24)) }
    fun navCard(iconRes: Int, title: String, subtitle: String, onClick: () -> Unit) {
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(16), dp(16), dp(16), dp(16))
            background = ThemeEngine.rippleCard(this@showEcosystemHub, p, 14)
            isClickable = true; isFocusable = true
            MotionEngine.attachTactilePress(this, 0.98f)
            setOnClickListener { onClick() }
        }
        card.addView(android.widget.ImageView(this).apply {
            setImageResource(iconRes)
            imageTintList = android.content.res.ColorStateList.valueOf(p.accent)
        }, lp(dp(24), dp(24)).apply { marginEnd = dp(14) })
        val copy = column()
        copy.addView(TextView(this).apply { text = title; textSize = 15f; setTextColor(p.ink); typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL) })
        copy.addView(TextView(this).apply { text = subtitle; textSize = 12f; setTextColor(p.secondary) })
        card.addView(copy, lp(0, -2).apply { weight = 1f })
        box.addView(card, lp().apply { bottomMargin = dp(10) })
    }
    navCard(R.drawable.ic_skills, "Навыки (Skills)", "Включение и отключение встроенных и своих навыков") { showSkills() }
    navCard(R.drawable.ic_share_link, "Подключения и MCP", "Google Workspace, сервисы и внешние MCP-серверы") { showConnectors() }
    navCard(R.drawable.ic_mode_desktop, "Bit Client (ПК)", "Удалённое управление задачами на вашем компьютере") { showDesktopLink() }
    scroll.addView(box)
    content.addView(scroll, lp(-1, 0).apply { weight = 1f })
    MotionEngine.staggerChildren(box, stepMs = 28L)
}

internal fun MainActivity.showSkills() {
    featurePage("Навыки")
    val p = activePalette()
    val scroll = ScrollView(this)
    val box = column().apply { setPadding(dp(20), dp(12), dp(20), dp(24)) }
    repeat(4) { box.addView(ShimmerBarView(this, 12f), lp(-1, dp(64)).apply { bottomMargin = dp(10) }) }
    scroll.addView(box)
    content.addView(scroll, lp(-1, 0).apply { weight = 1f })
    background {
        try {
            val res = JSONObject(api.api("/skills"))
            val items = res.optJSONArray("items") ?: JSONArray()
            ui {
                box.removeAllViews()
                if (items.length() == 0) box.addView(body("Навыков пока нет."))
                for (i in 0 until items.length()) {
                    val s = items.getJSONObject(i)
                    val name = s.optString("name")
                    val title = s.optString("title", name)
                    val desc = s.optString("description")
                    val enabled = s.optBoolean("enabled", true)
                    val card = LinearLayout(this@showSkills).apply {
                        orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
                        setPadding(dp(14), dp(12), dp(14), dp(12))
                        background = ThemeEngine.cardDrawable(this@showSkills, p, 14)
                    }
                    val copy = column()
                    copy.addView(TextView(this@showSkills).apply { text = title; textSize = 15f; setTextColor(p.ink); typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL) })
                    if (desc.isNotBlank()) copy.addView(TextView(this@showSkills).apply { text = desc; textSize = 12f; setTextColor(p.secondary); maxLines = 2 })
                    card.addView(copy, lp(0, -2).apply { weight = 1f; marginEnd = dp(10) })
                    val toggle = MaterialSwitch(this@showSkills).apply {
                        isChecked = enabled
                        setOnCheckedChangeListener { _, checked ->
                            background {
                                api.request("/skills/$name", "PATCH", JSONObject().put("enabled", checked))
                                ui { notice(if (checked) "Навык включён" else "Навык выключен") }
                            }
                        }
                    }
                    card.addView(toggle)
                    box.addView(card, lp().apply { bottomMargin = dp(8) })
                }
                MotionEngine.staggerChildren(box, stepMs = 16L, maxItems = 12)
            }
        } catch (e: Exception) {
            ui { box.removeAllViews(); box.addView(body(e.message ?: "Не удалось загрузить навыки")) }
        }
    }
}

internal fun MainActivity.showConnectors() {
    featurePage("Подключения и MCP")
    val p = activePalette()
    val scroll = ScrollView(this)
    val box = column().apply { setPadding(dp(20), dp(12), dp(20), dp(24)) }
    scroll.addView(box)
    content.addView(scroll, lp(-1, 0).apply { weight = 1f })
    background {
        try {
            val arr = JSONArray(api.api("/connectors"))
            ui {
                box.removeAllViews()
                box.addView(filledButton("Подключить Google Workspace") {
                    background {
                        val res = JSONObject(api.api("/connectors/google/start?origin=${Uri.encode("https://bit-think.space")}"))
                        val url = res.optString("url")
                        ui { if (url.startsWith("https://")) runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } else notice("Не удалось начать авторизацию Google") }
                    }
                }, lp().apply { bottomMargin = dp(10) })
                box.addView(textButton("Добавить MCP-сервер") {
                    val (nb, ne) = field("Название", View.generateViewId(), InputType.TYPE_CLASS_TEXT)
                    val (ub, ue) = field("URL сервера (https://...)", View.generateViewId(), InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI)
                    val (tb, te) = field("Токен (необязательно)", View.generateViewId(), InputType.TYPE_CLASS_TEXT)
                    val wrap = column().apply { setPadding(dp(20), dp(8), dp(20), 0); addView(nb); addView(ub, lp().apply { topMargin = dp(8) }); addView(tb, lp().apply { topMargin = dp(8) }) }
                    MaterialAlertDialogBuilder(this@showConnectors).setTitle("Новый MCP-сервер").setView(wrap)
                        .setNegativeButton("Отмена", null).setPositiveButton("Добавить") { _, _ ->
                            val n = ne.text.toString().trim(); val u = ue.text.toString().trim()
                            if (n.isBlank() || !u.startsWith("https://")) { notice("Укажите название и HTTPS URL"); return@setPositiveButton }
                            val payload = JSONObject().put("url", u).put("token", te.text.toString().trim()).put("allowed_tools", JSONArray())
                            background {
                                api.api("/connectors", JSONObject().put("type", "mcp").put("name", n).put("payload", payload))
                                ui { showConnectors(); notice("MCP подключён") }
                            }
                        }.show()
                }, lp().apply { bottomMargin = dp(14) })

                if (arr.length() == 0) box.addView(body("Пока нет активных подключений."))
                for (i in 0 until arr.length()) {
                    val c = arr.getJSONObject(i)
                    val id = c.optInt("id")
                    val card = LinearLayout(this@showConnectors).apply {
                        orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
                        setPadding(dp(14), dp(12), dp(14), dp(12))
                        background = ThemeEngine.cardDrawable(this@showConnectors, p, 14)
                    }
                    val copy = column()
                    copy.addView(TextView(this@showConnectors).apply { text = c.optString("name"); textSize = 15f; setTextColor(p.ink); typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL) })
                    copy.addView(TextView(this@showConnectors).apply { text = c.optString("type").uppercase() + c.optString("hint").takeIf { it.isNotBlank() && it != "null" }?.let { " · $it" }.orEmpty(); textSize = 12f; setTextColor(p.secondary) })
                    card.addView(copy, lp(0, -2).apply { weight = 1f })
                    card.addView(textButton("Откл.") {
                        background { api.request("/connectors/$id", "DELETE"); ui { showConnectors(); notice("Отключено") } }
                    })
                    box.addView(card, lp().apply { bottomMargin = dp(8) })
                }
            }
        } catch (e: Exception) {
            ui { box.addView(body(e.message ?: "Не удалось загрузить подключения")) }
        }
    }
}

internal fun MainActivity.showDesktopLink() {
    featurePage("Bit Client (ПК)")
    val p = activePalette()
    val scroll = ScrollView(this)
    val box = column().apply { setPadding(dp(20), dp(12), dp(20), dp(24)) }
    scroll.addView(box)
    content.addView(scroll, lp(-1, 0).apply { weight = 1f })
    background {
        try {
            val link = JSONObject(api.api("/desktop/link"))
            val online = link.optBoolean("online", false)
            val sessions = link.optJSONArray("sessions") ?: JSONArray()
            ui {
                box.removeAllViews()
                val headerCard = column().apply {
                    setPadding(dp(16), dp(14), dp(16), dp(14))
                    background = ThemeEngine.cardDrawable(this@showDesktopLink, p, 14)
                }
                val dotRow = LinearLayout(this@showDesktopLink).apply { gravity = Gravity.CENTER_VERTICAL }
                dotRow.addView(PulseDotView(this@showDesktopLink, if (online) p.success else p.muted), lp(dp(14), dp(14)).apply { marginEnd = dp(8) })
                dotRow.addView(TextView(this@showDesktopLink).apply {
                    text = if (online) "В сети · ${link.optString("device_name", "Компьютер")}" else "ПК не в сети"
                    textSize = 15f; setTextColor(p.ink); typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
                })
                headerCard.addView(dotRow)
                val ver = link.optString("client_version")
                if (ver.isNotBlank()) headerCard.addView(TextView(this@showDesktopLink).apply { text = "Версия клиента: $ver"; textSize = 12f; setTextColor(p.secondary) }, lp().apply { topMargin = dp(4) })
                box.addView(headerCard, lp().apply { bottomMargin = dp(14) })

                if (sessions.length() == 0) box.addView(body("Нет активных сессий на компьютере."))
                for (i in 0 until sessions.length()) {
                    val s = sessions.getJSONObject(i)
                    val sid = s.optString("id")
                    val approval = s.optJSONObject("pending_approval")
                    val card = column().apply {
                        setPadding(dp(14), dp(12), dp(14), dp(12))
                        background = ThemeEngine.cardDrawable(this@showDesktopLink, p, 14, selected = approval != null)
                    }
                    card.addView(TextView(this@showDesktopLink).apply { text = s.optString("title", "Сессия"); textSize = 15f; setTextColor(p.ink); typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL) })
                    card.addView(TextView(this@showDesktopLink).apply { text = "Статус: ${s.optString("status")}"; textSize = 12f; setTextColor(p.secondary) })
                    if (approval != null) {
                        val toolId = approval.optString("tool_id")
                        card.addView(TextView(this@showDesktopLink).apply {
                            text = "Требует подтверждения: ${approval.optString("name")} — ${approval.optString("summary")}"
                            textSize = 13f; setTextColor(p.warning)
                        }, lp().apply { topMargin = dp(8) })
                        val row = LinearLayout(this@showDesktopLink).apply { orientation = LinearLayout.HORIZONTAL }
                        row.addView(textButton("Разрешить") {
                            background { api.api("/desktop/link/sessions/$sid/approval", JSONObject().put("tool_id", toolId).put("allow", true)); ui { showDesktopLink() } }
                        })
                        row.addView(textButton("Запретить") {
                            background { api.api("/desktop/link/sessions/$sid/approval", JSONObject().put("tool_id", toolId).put("allow", false)); ui { showDesktopLink() } }
                        })
                        card.addView(row)
                    }
                    box.addView(card, lp().apply { bottomMargin = dp(10) })
                }
            }
        } catch (e: Exception) {
            ui { box.addView(body(e.message ?: "Не удалось проверить подключение Bit Client")) }
        }
    }
}
