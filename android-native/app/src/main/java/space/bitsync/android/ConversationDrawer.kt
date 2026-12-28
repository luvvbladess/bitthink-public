package space.bitsync.android

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Handler
import android.os.Looper
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.ContextCompat
import androidx.core.graphics.ColorUtils
import androidx.core.view.GravityCompat
import androidx.core.widget.doAfterTextChanged
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.google.android.material.textfield.TextInputEditText
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit

internal sealed class DrawerRow {
    data class Header(val title: String) : DrawerRow()
    data class Chat(val json: JSONObject, val pinned: Boolean, val active: Boolean) : DrawerRow()
}

internal object PinnedChats {
    private const val PREFS = "pinned_chats"
    fun get(context: Context): Set<String> =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getStringSet("ids", emptySet())?.toSet() ?: emptySet()

    fun toggle(context: Context, id: String): Boolean {
        val current = get(context).toMutableSet()
        val added = if (current.contains(id)) { current.remove(id); false } else { current.add(id); true }
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putStringSet("ids", current).apply()
        return added
    }
}

internal fun groupConversations(entries: List<JSONObject>, pinned: Set<String>, activeJobs: Set<String>): List<DrawerRow> {
    val rows = mutableListOf<DrawerRow>()
    val pinnedList = entries.filter { it.optString("id") in pinned }
    if (pinnedList.isNotEmpty()) {
        rows.add(DrawerRow.Header("Закреплённые"))
        pinnedList.forEach { rows.add(DrawerRow.Chat(it, true, it.optString("id") in activeJobs)) }
    }
    val today = LocalDate.now()
    val groups = linkedMapOf<String, MutableList<JSONObject>>(
        "Сегодня" to mutableListOf(),
        "Вчера" to mutableListOf(),
        "На этой неделе" to mutableListOf(),
        "В этом месяце" to mutableListOf(),
        "Ранее" to mutableListOf()
    )
    entries.filter { it.optString("id") !in pinned }.forEach { entry ->
        val date = parseEntryDate(entry)
        val bucket = when {
            date == null -> "Ранее"
            date == today -> "Сегодня"
            date == today.minusDays(1) -> "Вчера"
            ChronoUnit.DAYS.between(date, today) <= 7 -> "На этой неделе"
            ChronoUnit.DAYS.between(date, today) <= 30 -> "В этом месяце"
            else -> "Ранее"
        }
        groups[bucket]!!.add(entry)
    }
    groups.forEach { (title, list) ->
        if (list.isNotEmpty()) {
            rows.add(DrawerRow.Header(title))
            list.forEach { rows.add(DrawerRow.Chat(it, false, it.optString("id") in activeJobs)) }
        }
    }
    return rows
}

private fun parseEntryDate(entry: JSONObject): LocalDate? {
    val raw = entry.optString("updated_at").ifBlank { entry.optString("created_at") }
    if (raw.isBlank() || raw == "null") return null
    raw.toLongOrNull()?.let { num ->
        val millis = if (num < 10_000_000_000L) num * 1000L else num
        return runCatching { Instant.ofEpochMilli(millis).atZone(ZoneId.systemDefault()).toLocalDate() }.getOrNull()
    }
    return runCatching { Instant.parse(raw).atZone(ZoneId.systemDefault()).toLocalDate() }.getOrNull()
        ?: runCatching { LocalDate.parse(raw.take(10)) }.getOrNull()
}

internal fun MainActivity.fillConversationDrawer() {
    val ticket = ++drawerRequest
    val p = activePalette()
    drawerPanel.removeAllViews()
    // Rounded floating drawer sheet on right edge
    drawerPanel.background = GradientDrawable().apply {
        setColor(p.sidebar)
        val r = dp(24).toFloat()
        cornerRadii = floatArrayOf(0f, 0f, r, r, r, r, 0f, 0f)
    }
    if (p.isGlass) drawerPanel.background = ThemeEngine.glassSidebar(this, p)
    val area = column().apply { setPadding(dp(16), dp(14), dp(16), dp(14)) }
    drawerPanel.addView(area, lp(-1, -1))

    // Clean airy Stolzl header
    val header = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
    header.addView(ImageView(this).apply {
        setImageResource(R.drawable.ic_brand)
        imageTintList = ColorStateList.valueOf(p.accent)
    }, lp(dp(22), dp(22)).apply { marginStart = dp(6); marginEnd = dp(10) })
    header.addView(TextView(this).apply {
        text = "Bit-Think"
        textSize = 19f
        letterSpacing = -0.02f
        typeface = Fonts.brandMedium(this@fillConversationDrawer)
        setTextColor(p.ink)
    }, lp(0, -2).apply { weight = 1f })
    header.addView(ImageView(this).apply {
        setImageResource(R.drawable.ic_mode_close)
        imageTintList = ColorStateList.valueOf(p.secondary)
        setPadding(dp(12), dp(12), dp(12), dp(12))
        contentDescription = "Закрыть беседы"; isFocusable = true; isClickable = true
        val mask = GradientDrawable().apply { setColor(android.graphics.Color.WHITE); cornerRadius = dp(999).toFloat() }
        background = RippleDrawable(ColorStateList.valueOf(p.ripple), null, mask)
        setOnClickListener { drawerLayout.closeDrawer(GravityCompat.START) }
    }, lp(dp(48), dp(48)))
    area.addView(header, lp().apply { bottomMargin = dp(12) })

    // Primary airy "Новая беседа" pill
    val newChatBtn = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
        minimumHeight = dp(48)
        setPadding(dp(14), dp(12), dp(14), dp(12))
        background = ThemeEngine.rippleCard(this@fillConversationDrawer, p, 14, selected = true)
        isClickable = true; isFocusable = true
        MotionEngine.attachTactilePress(this, 0.98f)
        setOnClickListener { drawerLayout.closeDrawer(GravityCompat.START); selectConversation("", "Bit-Think") }
    }
    newChatBtn.addView(ImageView(this).apply {
        setImageResource(R.drawable.ic_add)
        imageTintList = ColorStateList.valueOf(p.accent)
    }, lp(dp(18), dp(18)).apply { marginEnd = dp(10) })
    newChatBtn.addView(TextView(this).apply {
        text = "Новая беседа"; textSize = 14.5f; setTextColor(p.ink)
        typeface = Fonts.bodySemiBold(this@fillConversationDrawer)
    })
    area.addView(newChatBtn, lp().apply { bottomMargin = dp(10) })

    // Soft pill search bar
    val search = TextInputEditText(this).apply {
        hint = "Поиск…"; textSize = 14.5f; typeface = Fonts.body(this@fillConversationDrawer)
        setSingleLine(true); minHeight = dp(48)
        setPadding(dp(14), dp(12), dp(14), dp(12)); setTextColor(p.ink); setHintTextColor(p.muted)
        val fill = if (p.isGlass) ColorUtils.setAlphaComponent(p.ink, if (p.isDark) 18 else 12) else p.surface
        background = GradientDrawable().apply { setColor(fill); cornerRadius = dp(14).toFloat() }
        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
    }
    area.addView(search, lp().apply { bottomMargin = dp(8) })

    val state = TextView(this).apply {
        text = "Загружаем…"; textSize = 13f; typeface = Fonts.body(this@fillConversationDrawer)
        setPadding(dp(10), dp(12), dp(10), dp(12)); setTextColor(p.muted)
    }
    area.addView(state)

    val list = RecyclerView(this).apply {
        layoutManager = LinearLayoutManager(this@fillConversationDrawer); itemAnimator = null
    }
    area.addView(list, lp(-1, 0).apply { weight = 1f })

    // Subtle hairline + intuitive 2×3 labeled tile grid (all 48dp+ touch targets, zero cryptic icons)
    area.addView(View(this).apply {
        setBackgroundColor(ColorUtils.setAlphaComponent(p.ink, if (p.isDark) 24 else 18))
    }, lp(-1, maxOf(1, dp(1))).apply { topMargin = dp(8); bottomMargin = dp(10) })

    fun navTile(title: String, iconRes: Int, action: () -> Unit) = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
        minimumHeight = dp(48); setPadding(dp(12), dp(10), dp(10), dp(10))
        background = ThemeEngine.rippleCard(this@fillConversationDrawer, p, 12, elevated = false)
        isClickable = true; isFocusable = true
        contentDescription = title
        MotionEngine.attachTactilePress(this, 0.97f)
        addView(ImageView(this@fillConversationDrawer).apply {
            setImageResource(iconRes); imageTintList = ColorStateList.valueOf(p.secondary)
        }, lp(dp(18), dp(18)).apply { marginEnd = dp(8) })
        addView(TextView(this@fillConversationDrawer).apply {
            text = title; textSize = 13f; setTextColor(p.ink)
            typeface = Fonts.bodyMedium(this@fillConversationDrawer)
            maxLines = 1; ellipsize = TextUtils.TruncateAt.END
        }, lp(0, -2).apply { weight = 1f })
        setOnClickListener { Haptics.tick(this); drawerLayout.closeDrawer(GravityCompat.START); action() }
    }

    fun tileRow(left: View, right: View) = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        addView(left, LinearLayout.LayoutParams(0, -2, 1f).apply { marginEnd = dp(6) })
        addView(right, LinearLayout.LayoutParams(0, -2, 1f))
    }

    area.addView(tileRow(
        navTile("Проекты", R.drawable.ic_projects) { showProjects() },
        navTile("Библиотека", R.drawable.ic_library) { showLibrary() }
    ), lp().apply { bottomMargin = dp(6) })
    area.addView(tileRow(
        navTile("Задачи", R.drawable.ic_tasks) { showTasks() },
        navTile("Внешний вид", R.drawable.ic_palette) { showAppearance() }
    ), lp().apply { bottomMargin = dp(6) })
    area.addView(tileRow(
        navTile("Навыки", R.drawable.ic_skills) { showEcosystemHub() },
        navTile("Корзина", R.drawable.ic_mode_document) { showTrash() }
    ), lp().apply { bottomMargin = dp(10) })

    val profileCard = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
        minimumHeight = dp(56)
        setPadding(dp(12), dp(10), dp(14), dp(10))
        background = ThemeEngine.rippleCard(this@fillConversationDrawer, p, 16, elevated = false)
        isClickable = true; isFocusable = true
        contentDescription = "Личный кабинет"
        MotionEngine.attachTactilePress(this, 0.97f)
        setOnClickListener { Haptics.tap(this); drawerLayout.closeDrawer(GravityCompat.START); showProfile() }
    }
    profileCard.addView(TextView(this).apply {
        text = "B"; textSize = 15f; typeface = Fonts.brandMedium(this@fillConversationDrawer)
        setTextColor(p.onAccent); gravity = Gravity.CENTER
        background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(p.accent) }
    }, lp(dp(34), dp(34)).apply { marginEnd = dp(12) })
    val profileCopy = column()
    profileCopy.addView(TextView(this).apply {
        text = "Личный кабинет"; textSize = 14.5f
        typeface = Fonts.bodySemiBold(this@fillConversationDrawer); setTextColor(p.ink)
    })
    profileCopy.addView(TextView(this).apply {
        text = "Профиль, тариф и настройки"; textSize = 12f
        typeface = Fonts.body(this@fillConversationDrawer); setTextColor(p.muted)
        maxLines = 1; ellipsize = TextUtils.TruncateAt.END
    }, lp().apply { topMargin = dp(1) })
    profileCard.addView(profileCopy, lp(0, -2).apply { weight = 1f })
    profileCard.addView(TextView(this).apply { text = "›"; textSize = 20f; setTextColor(p.muted) })
    area.addView(profileCard, lp())

    var queryVersion = 0
    fun fetch(query: String) {
        val version = ++queryVersion
        state.text = if (query.isBlank()) "Загружаем…" else "Ищем…"; state.visibility = View.VISIBLE
        background {
            try {
                val path = if (query.isBlank()) "/conversations?limit=100" else "/conversations/search?q=${android.net.Uri.encode(query)}"
                val data = JSONArray(api.api(path))
                val entries = (0 until data.length()).map { data.getJSONObject(it) }
                val pinned = PinnedChats.get(this@fillConversationDrawer)
                val grouped = if (query.isBlank()) groupConversations(entries, pinned, activeJobCids)
                else entries.map { DrawerRow.Chat(it, it.optString("id") in pinned, it.optString("id") in activeJobCids) }
                ui {
                    if (ticket != drawerRequest || version != queryVersion) return@ui
                    state.text = if (query.isBlank()) "Пока нет бесед" else "Ничего не найдено"
                    state.visibility = if (entries.isEmpty()) View.VISIBLE else View.GONE
                    list.adapter = DrawerEntriesAdapter(this@fillConversationDrawer, grouped, p)
                }
            } catch (_: Exception) {
                ui {
                    if (ticket == drawerRequest && version == queryVersion) {
                        state.text = "Не удалось загрузить."
                        state.visibility = View.VISIBLE
                    }
                }
            }
        }
    }
    val debounce = Handler(Looper.getMainLooper()); var queued: Runnable? = null
    search.doAfterTextChanged {
        queued?.let { debounce.removeCallbacks(it) }
        val value = it.toString().trim()
        queued = Runnable { if (ticket == drawerRequest && drawerLayout.isDrawerOpen(GravityCompat.START)) fetch(value) }.also { debounce.postDelayed(it, 300) }
    }
    fetch("")
}

private class DrawerEntriesAdapter(
    val app: MainActivity,
    val rows: List<DrawerRow>,
    val p: PaletteColors
) : RecyclerView.Adapter<RecyclerView.ViewHolder>() {
    class HeaderHolder(val text: TextView) : RecyclerView.ViewHolder(text)
    class ChatHolder(val root: LinearLayout, val text: TextView, val pin: ImageView, val dot: PulseDotView) : RecyclerView.ViewHolder(root)

    override fun getItemCount() = rows.size
    override fun getItemViewType(position: Int) = if (rows[position] is DrawerRow.Header) 0 else 1

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): RecyclerView.ViewHolder {
        if (viewType == 0) {
            val tv = TextView(app).apply {
                textSize = 11f
                typeface = Fonts.bodySemiBold(app)
                setTextColor(p.muted)
                setPadding(app.dp(10), app.dp(14), app.dp(10), app.dp(4))
                layoutParams = RecyclerView.LayoutParams(-1, -2)
            }
            return HeaderHolder(tv)
        }
        val root = LinearLayout(app).apply {
            orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
            minimumHeight = app.dp(48)
            setPadding(app.dp(12), app.dp(11), app.dp(12), app.dp(11))
            isClickable = true; isFocusable = true
            layoutParams = RecyclerView.LayoutParams(-1, -2).apply { bottomMargin = app.dp(2) }
        }
        val dot = PulseDotView(app, p.accent).apply { visibility = View.GONE }
        root.addView(dot, LinearLayout.LayoutParams(app.dp(10), app.dp(10)).apply { marginEnd = app.dp(8) })
        val label = TextView(app).apply {
            textSize = 14f; typeface = Fonts.body(app); setTextColor(p.ink)
            maxLines = 1; ellipsize = TextUtils.TruncateAt.END
        }
        root.addView(label, LinearLayout.LayoutParams(0, -2, 1f))
        val pin = ImageView(app).apply {
            setImageResource(R.drawable.ic_pin)
            imageTintList = ColorStateList.valueOf(p.accent)
            visibility = View.GONE
        }
        root.addView(pin, LinearLayout.LayoutParams(app.dp(13), app.dp(13)).apply { marginStart = app.dp(6) })
        return ChatHolder(root, label, pin, dot)
    }

    override fun onBindViewHolder(holder: RecyclerView.ViewHolder, position: Int) {
        when (val row = rows[position]) {
            is DrawerRow.Header -> (holder as HeaderHolder).text.text = row.title
            is DrawerRow.Chat -> {
                val h = holder as ChatHolder
                val entry = row.json
                val name = entry.optString("title").ifBlank { "Беседа" }
                val id = entry.getString("id")
                h.text.text = name
                h.root.isSelected = id == app.cid
                val fill = if (id == app.cid) p.accentSoft else android.graphics.Color.TRANSPARENT
                val shape = GradientDrawable().apply { setColor(fill); cornerRadius = app.dp(11).toFloat() }
                val mask = GradientDrawable().apply { setColor(android.graphics.Color.WHITE); cornerRadius = app.dp(11).toFloat() }
                h.root.background = RippleDrawable(ColorStateList.valueOf(p.ripple), shape, mask)
                h.pin.visibility = if (row.pinned) View.VISIBLE else View.GONE
                h.dot.visibility = if (row.active) View.VISIBLE else View.GONE
                h.root.setOnClickListener { app.selectConversation(id, name) }
                h.root.setOnLongClickListener { app.conversationActions(id, name); true }
            }
        }
    }
}
