package space.bitsync.android

import android.graphics.Typeface
import android.net.Uri
import android.text.InputType
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.google.android.material.tabs.TabLayout
import org.json.JSONArray
import org.json.JSONObject

internal fun MainActivity.showProjects() {
    featurePage("Проекты")
    val p = activePalette()
    val scroll = ScrollView(this)
    val container = column().apply { setPadding(dp(20), dp(12), dp(20), dp(24)) }
    val shimmer = column().apply {
        repeat(4) { addView(ShimmerBarView(this@showProjects, 12f), lp(-1, dp(64)).apply { bottomMargin = dp(10) }) }
    }
    container.addView(shimmer, lp())
    scroll.addView(container)
    content.addView(scroll, lp(-1, 0).apply { weight = 1f })

    background {
        try {
            val arr = JSONArray(api.api("/projects"))
            val currentProjectId = if (cid.isNotBlank()) runCatching { JSONObject(api.api("/projects/chat/$cid")).optString("project_id").takeIf { it != "null" && it.isNotBlank() } }.getOrNull() else null
            ui {
                container.removeAllViews()
                container.addView(filledButton("Новый проект") {
                    val (box, edit) = field("Название проекта", View.generateViewId(), InputType.TYPE_CLASS_TEXT)
                    box.setPadding(dp(20), dp(8), dp(20), 0)
                    MaterialAlertDialogBuilder(this@showProjects).setTitle("Новый проект").setView(box)
                        .setNegativeButton("Отмена", null).setPositiveButton("Создать") { _, _ ->
                            val name = edit.text.toString().trim()
                            if (name.isBlank()) { notice("Введите название"); return@setPositiveButton }
                            background {
                                api.api("/projects", JSONObject().put("name", name))
                                ui { showProjects(); notice("Проект создан") }
                            }
                        }.show()
                }, lp().apply { bottomMargin = dp(16) })

                if (arr.length() == 0) {
                    container.addView(body("Проектов пока нет. Создайте проект, чтобы объединять беседы, материалы и результаты."))
                }
                for (i in 0 until arr.length()) {
                    val item = arr.getJSONObject(i)
                    val pid = item.optString("id")
                    val name = item.optString("name", "Проект")
                    val chats = item.optJSONArray("chat_ids")?.length() ?: 0
                    val isLinked = pid == currentProjectId
                    val card = column().apply {
                        setPadding(dp(16), dp(14), dp(16), dp(14))
                        background = ThemeEngine.rippleCard(this@showProjects, p, 14, elevated = false, selected = isLinked)
                        isClickable = true; isFocusable = true
                        MotionEngine.attachTactilePress(this, 0.98f)
                        setOnClickListener { showProjectWorkspace(pid, name) }
                        setOnLongClickListener {
                            val opts = mutableListOf("Открыть", "Переименовать")
                            if (cid.isNotBlank()) opts.add(if (isLinked) "Отвязать текущую беседу" else "Привязать текущую беседу")
                            opts.add("Удалить проект")
                            MaterialAlertDialogBuilder(this@showProjects).setTitle(name).setItems(opts.toTypedArray()) { _, which ->
                                when (opts[which]) {
                                    "Открыть" -> showProjectWorkspace(pid, name)
                                    "Переименовать" -> {
                                        val (b, e) = field("Название", View.generateViewId(), InputType.TYPE_CLASS_TEXT)
                                        e.setText(name); b.setPadding(dp(20), dp(8), dp(20), 0)
                                        MaterialAlertDialogBuilder(this@showProjects).setTitle("Переименовать").setView(b)
                                            .setNegativeButton("Отмена", null).setPositiveButton("Сохранить") { _, _ ->
                                                val v = e.text.toString().trim()
                                                if (v.isNotBlank()) background { api.request("/projects/$pid", "PATCH", JSONObject().put("name", v)); ui { showProjects() } }
                                            }.show()
                                    }
                                    "Привязать текущую беседу" -> background { api.request("/projects/chat/$cid", "PUT", JSONObject().put("project_id", pid)); ui { notice("Беседа добавлена в проект"); showProjects() } }
                                    "Отвязать текущую беседу" -> background { api.request("/projects/chat/$cid", "PUT", JSONObject().put("project_id", JSONObject.NULL)); ui { notice("Беседа отвязана"); showProjects() } }
                                    "Удалить проект" -> MaterialAlertDialogBuilder(this@showProjects).setTitle("Удалить проект «$name»?").setMessage("Беседы внутри останутся в истории.")
                                        .setNegativeButton("Отмена", null).setPositiveButton("Удалить") { _, _ ->
                                            background { api.request("/projects/$pid", "DELETE"); ui { showProjects(); notice("Проект удалён") } }
                                        }.show()
                                }
                            }.show()
                            true
                        }
                    }
                    card.addView(TextView(this@showProjects).apply {
                        text = name; textSize = 16f; setTextColor(p.ink)
                        typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
                    })
                    card.addView(TextView(this@showProjects).apply {
                        text = "Бесед: $chats" + if (isLinked) " · текущая беседа здесь" else ""
                        textSize = 13f; setTextColor(if (isLinked) p.accent else p.secondary)
                    }, lp().apply { topMargin = dp(4) })
                    container.addView(card, lp().apply { bottomMargin = dp(10) })
                }
                MotionEngine.staggerChildren(container, stepMs = 22L)
            }
        } catch (e: Exception) {
            ui { container.removeAllViews(); container.addView(body(e.message ?: "Не удалось загрузить проекты")) }
        }
    }
}

internal fun MainActivity.showProjectWorkspace(pid: String, name: String) {
    featurePage(name)
    val p = activePalette()
    val tabs = TabLayout(this).apply {
        setBackgroundColor(p.bg)
        setSelectedTabIndicatorColor(p.accent)
        setTabTextColors(p.muted, p.accent)
        addTab(newTab().setText("Материалы"))
        addTab(newTab().setText("Результаты"))
        addTab(newTab().setText("Память"))
    }
    content.addView(tabs, lp())

    val (searchBox, searchInput) = field("Поиск по проекту", View.generateViewId(), InputType.TYPE_CLASS_TEXT)
    content.addView(searchBox, lp().apply { setMargins(dp(20), dp(12), dp(20), dp(8)) })

    val scroll = ScrollView(this)
    val bodyBox = column().apply { setPadding(dp(20), dp(8), dp(20), dp(24)) }
    scroll.addView(bodyBox)
    content.addView(scroll, lp(-1, 0).apply { weight = 1f })

    var workspaceData: JSONObject? = null
    var activeTab = 0

    fun renderTab() {
        val data = workspaceData ?: return
        bodyBox.removeAllViews()
        val entries = data.optJSONArray("entries") ?: JSONArray()
        val chats = data.optJSONArray("chats") ?: JSONArray()

        if (activeTab == 2) {
            // Memory / Notes + Linked Chats
            bodyBox.addView(filledButton("Добавить заметку") {
                val (tb, te) = field("Заголовок", View.generateViewId(), InputType.TYPE_CLASS_TEXT)
                val (bb, be) = field("Текст заметки", View.generateViewId(), InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE)
                be.setSingleLine(false); be.minLines = 3
                val wrap = column().apply { setPadding(dp(20), dp(8), dp(20), 0); addView(tb); addView(bb, lp().apply { topMargin = dp(10) }) }
                MaterialAlertDialogBuilder(this@showProjectWorkspace).setTitle("Новая заметка в проект").setView(wrap)
                    .setNegativeButton("Отмена", null).setPositiveButton("Сохранить") { _, _ ->
                        val t = te.text.toString().trim(); val b = be.text.toString().trim()
                        if (t.isBlank() || b.isBlank()) { notice("Заполните заголовок и текст"); return@setPositiveButton }
                        background {
                            api.api("/projects/$pid/entries", JSONObject().put("title", t).put("body", b).put("kind", "note"))
                            ui { showProjectWorkspace(pid, name) }
                        }
                    }.show()
            }, lp().apply { bottomMargin = dp(14) })

            val notes = (0 until entries.length()).map { entries.getJSONObject(it) }
                .filter { it.optString("kind") in listOf("note", "decision", "source") }
            if (notes.isEmpty()) bodyBox.addView(body("Заметок и решений пока нет."))
            notes.forEach { e ->
                val card = column().apply {
                    setPadding(dp(14), dp(12), dp(14), dp(12))
                    background = ThemeEngine.rippleCard(this@showProjectWorkspace, p, 12, elevated = false)
                    isClickable = true; isFocusable = true
                    setOnClickListener {
                        background {
                            val full = JSONObject(api.api("/projects/$pid/entries/${e.optString("id")}"))
                            ui {
                                MaterialAlertDialogBuilder(this@showProjectWorkspace)
                                    .setTitle(full.optString("title"))
                                    .setMessage(full.optString("body"))
                                    .setPositiveButton("Закрыть", null).show()
                            }
                        }
                    }
                }
                card.addView(TextView(this@showProjectWorkspace).apply { text = e.optString("title"); textSize = 15f; setTextColor(p.ink); typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL) })
                card.addView(TextView(this@showProjectWorkspace).apply { text = "${e.optString("kind")} · v${e.optInt("revision", 1)}"; textSize = 12f; setTextColor(p.muted) })
                bodyBox.addView(card, lp().apply { bottomMargin = dp(8) })
            }

            if (chats.length() > 0) {
                bodyBox.addView(TextView(this@showProjectWorkspace).apply {
                    text = "Беседы в проекте"; textSize = 13f; setTextColor(p.muted); setPadding(dp(4), dp(16), dp(4), dp(8))
                })
                for (i in 0 until chats.length()) {
                    val c = chats.getJSONObject(i)
                    val cidItem = c.optString("id")
                    val ctitle = c.optString("title", "Беседа")
                    bodyBox.addView(textButton(ctitle) { selectConversation(cidItem, ctitle) }.apply { gravity = Gravity.START or Gravity.CENTER_VERTICAL }, lp())
                }
            }
        } else {
            val wanted = if (activeTab == 0) { k: String -> k == "file" || k == "source" || k == "note" } else { k: String -> k in listOf("result", "report", "table", "slides") }
            val filtered = (0 until entries.length()).map { entries.getJSONObject(it) }.filter { wanted(it.optString("kind")) }
            if (filtered.isEmpty()) bodyBox.addView(body(if (activeTab == 0) "Материалов пока нет." else "Сохранённых результатов пока нет."))
            filtered.forEach { e ->
                val eid = e.optString("id")
                val etitle = e.optString("title", "Запись")
                val card = column().apply {
                    setPadding(dp(14), dp(12), dp(14), dp(12))
                    background = ThemeEngine.rippleCard(this@showProjectWorkspace, p, 12, elevated = false)
                    isClickable = true; isFocusable = true
                    MotionEngine.attachTactilePress(this, 0.98f)
                    setOnClickListener {
                        background {
                            val full = JSONObject(api.api("/projects/$pid/entries/$eid"))
                            ui {
                                val opts = if (activeTab == 1) arrayOf("Просмотреть", "Экспорт Word (.docx)", "Экспорт Excel (.xlsx)", "Экспорт PowerPoint (.pptx)") else arrayOf("Просмотреть")
                                MaterialAlertDialogBuilder(this@showProjectWorkspace)
                                    .setTitle(etitle)
                                    .setItems(opts) { _, idx ->
                                        when (idx) {
                                            0 -> MaterialAlertDialogBuilder(this@showProjectWorkspace).setTitle(etitle).setMessage(full.optString("body")).setPositiveButton("Закрыть", null).show()
                                            1 -> downloadResult("/projects/$pid/results/$eid/export/docx", "$etitle.docx")
                                            2 -> downloadResult("/projects/$pid/results/$eid/export/xlsx", "$etitle.xlsx")
                                            3 -> downloadResult("/projects/$pid/results/$eid/export/pptx", "$etitle.pptx")
                                        }
                                    }.show()
                            }
                        }
                    }
                }
                card.addView(TextView(this@showProjectWorkspace).apply { text = etitle; textSize = 15f; setTextColor(p.ink); maxLines = 2; ellipsize = TextUtils.TruncateAt.END; typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL) })
                card.addView(TextView(this@showProjectWorkspace).apply { text = "${e.optString("kind")} · ${e.optInt("chars", 0)} симв. · v${e.optInt("revision", 1)}"; textSize = 12f; setTextColor(p.muted) })
                bodyBox.addView(card, lp().apply { bottomMargin = dp(8) })
            }
        }
        MotionEngine.staggerChildren(bodyBox, stepMs = 18L, maxItems = 10)
    }

    tabs.addOnTabSelectedListener(object : TabLayout.OnTabSelectedListener {
        override fun onTabSelected(tab: TabLayout.Tab) { activeTab = tab.position; renderTab() }
        override fun onTabUnselected(tab: TabLayout.Tab) {}
        override fun onTabReselected(tab: TabLayout.Tab) {}
    })

    searchInput.setOnEditorActionListener { _, _, _ ->
        val q = searchInput.text.toString().trim()
        if (q.isNotBlank()) {
            hideKeyboard()
            background {
                val res = JSONArray(api.api("/projects/$pid/entries?q=${Uri.encode(q)}"))
                ui {
                    bodyBox.removeAllViews()
                    if (res.length() == 0) bodyBox.addView(body("По запросу «$q» ничего не найдено."))
                    for (i in 0 until res.length()) {
                        val e = res.getJSONObject(i)
                        val card = column().apply {
                            setPadding(dp(14), dp(12), dp(14), dp(12))
                            background = ThemeEngine.cardDrawable(this@showProjectWorkspace, p, 12)
                        }
                        card.addView(TextView(this@showProjectWorkspace).apply { text = e.optString("title"); textSize = 15f; setTextColor(p.ink); typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL) })
                        card.addView(TextView(this@showProjectWorkspace).apply { text = e.optString("body").take(260); textSize = 13f; setTextColor(p.secondary) })
                        bodyBox.addView(card, lp().apply { bottomMargin = dp(8) })
                    }
                }
            }
        } else renderTab()
        true
    }

    background {
        try {
            val data = JSONObject(api.api("/projects/$pid/workspace"))
            ui { workspaceData = data; renderTab() }
        } catch (e: Exception) {
            ui { bodyBox.addView(body(e.message ?: "Не удалось открыть проект")) }
        }
    }
}
