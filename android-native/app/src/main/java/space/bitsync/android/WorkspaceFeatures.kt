package space.bitsync.android

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.text.InputType
import android.view.View
import android.widget.ScrollView
import androidx.core.content.FileProvider
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.google.android.material.materialswitch.MaterialSwitch
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID

/** Native workspace screens use the same API contracts as the website. */
internal fun MainActivity.featurePage(name: String) {
    hideKeyboard(); screen("workspace", true); toolbar(name, true)
}
internal fun MainActivity.showModels() {
    hideKeyboard()
    background {
        val data = JSONObject(api.api("/models"))
        ui { showModeSheet(data) }
    }
}

internal fun MainActivity.showSearch() {
    featurePage("Поиск по беседам")
    val (box,query)=field("Что найти",View.generateViewId(),InputType.TYPE_CLASS_TEXT)
    content.addView(box,lp().apply{setMargins(dp(24),dp(16),dp(24),dp(8))})
    val scroll=ScrollView(this);val results=column().apply{setPadding(dp(24),dp(16),dp(24),dp(24))}
    val search=filledButton("Найти") {
        val text=query.text.toString().trim()
        if(text.isBlank()) { box.error="Введите запрос";return@filledButton }
        hideKeyboard()
        background {
            val entries=JSONArray(api.api("/conversations/search?q=${Uri.encode(text)}"))
            ui {
                results.removeAllViews()
                if(entries.length()==0)results.addView(body("Ничего не найдено"))
                for(i in 0 until entries.length()){
                    val entry=entries.getJSONObject(i)
                    results.addView(textButton(entry.optString("title","Беседа")){selectConversation(entry.getString("id"),entry.optString("title","Беседа"))})
                    val snippet=entry.optString("snippet").takeIf{it!="null"}.orEmpty()
                    if(snippet.isNotBlank())results.addView(body(snippet))
                }
            }
        }
    }
    content.addView(search,lp().apply{setMargins(dp(24),0,dp(24),0)})
    scroll.addView(results);content.addView(scroll,lp(-1,0).apply{weight=1f})
}

internal fun MainActivity.conversationActions(id: String, name: String) {
    val isPinned = id in PinnedChats.get(this)
    MaterialAlertDialogBuilder(this).setTitle(name).setItems(arrayOf(if(isPinned)"Открепить" else "Закрепить","Переименовать","Удалить в корзину")) { _, action ->
        when(action) {
            0 -> {
                val nowPinned = PinnedChats.toggle(this, id)
                notice(if(nowPinned)"Беседа закреплена" else "Беседа откреплена")
                fillConversationDrawer()
            }
            1 -> {
                val (box,edit)=field("Название",View.generateViewId(),InputType.TYPE_CLASS_TEXT)
                edit.setText(name)
                MaterialAlertDialogBuilder(this).setTitle("Название беседы").setView(box)
                    .setNegativeButton("Отмена",null).setPositiveButton("Сохранить") { _,_ ->
                        val value=edit.text.toString().trim()
                        if(value.isBlank()) { notice("Введите название"); return@setPositiveButton }
                        background { api.request("/conversations/$id","PATCH",JSONObject().put("title",value)); ui { if(cid==id)title=value;showConversations() } }
                    }.show()
            }
            else -> MaterialAlertDialogBuilder(this).setTitle("Удалить беседу?").setMessage("Беседу можно будет восстановить из корзины.")
                .setNegativeButton("Отмена",null).setPositiveButton("Удалить") { _,_ ->
                    background {
                        api.request("/conversations/$id","DELETE")
                        ui {
                            if(cid==id)selectConversation("","Bit-Think") else fillConversationDrawer()
                            com.google.android.material.snackbar.Snackbar.make(host,"Беседа удалена в корзину",10000)
                                .setAction("Отменить"){
                                    background{api.api("/conversations/$id/restore",JSONObject());ui{notice("Беседа восстановлена");fillConversationDrawer()}}
                                }.show()
                        }
                    }
                }.show()
        }
    }.setNegativeButton("Закрыть",null).show()
}
internal fun MainActivity.emptyState(iconRes: Int, title: String, subtitle: String): View {
    val p = activePalette()
    return column().apply {
        gravity = android.view.Gravity.CENTER_HORIZONTAL
        setPadding(dp(24), dp(48), dp(24), dp(48))
        addView(android.widget.FrameLayout(this@emptyState).apply {
            background = android.graphics.drawable.GradientDrawable().apply {
                shape = android.graphics.drawable.GradientDrawable.OVAL
                setColor(p.accentSoft)
            }
            addView(android.widget.ImageView(this@emptyState).apply {
                setImageResource(iconRes)
                imageTintList = android.content.res.ColorStateList.valueOf(p.accent)
            }, android.widget.FrameLayout.LayoutParams(dp(24), dp(24), android.view.Gravity.CENTER))
        }, lp(dp(56), dp(56)).apply { bottomMargin = dp(14) })
        addView(android.widget.TextView(this@emptyState).apply {
            text = title; textSize = 17f; typeface = Fonts.brandMedium(this@emptyState)
            setTextColor(p.ink); gravity = android.view.Gravity.CENTER
        })
        addView(android.widget.TextView(this@emptyState).apply {
            text = subtitle; textSize = 13.5f; typeface = Fonts.body(this@emptyState)
            setTextColor(p.secondary); gravity = android.view.Gravity.CENTER
        }, lp().apply { topMargin = dp(6) })
    }
}

internal fun MainActivity.showTrash() {
    background {
        val entries=JSONArray(api.api("/conversations/trash"))
        ui {
            featurePage("Корзина")
            val p=activePalette()
            val scroll=ScrollView(this); val container=column().apply{setPadding(dp(18),dp(12),dp(18),dp(24))}
            if(entries.length()==0)container.addView(emptyState(R.drawable.ic_mode_document,"Корзина пуста","Удалённые беседы хранятся здесь 30 дней."))
            for(i in 0 until entries.length()) {
                val entry=entries.getJSONObject(i)
                val card=column().apply{setPadding(dp(16),dp(12),dp(16),dp(8));background=ThemeEngine.cardDrawable(this@showTrash,p,16)}
                card.addView(android.widget.TextView(this).apply{text=entry.optString("title");textSize=15f;typeface=Fonts.bodyMedium(this@showTrash);setTextColor(p.ink)})
                card.addView(textButton("Восстановить") {
                    background { api.api("/conversations/${entry.getString("id")}/restore",JSONObject());ui {showTrash();notice("Беседа восстановлена")} }
                }.apply{setTextColor(p.accent);gravity=android.view.Gravity.START or android.view.Gravity.CENTER_VERTICAL})
                container.addView(card,lp().apply{bottomMargin=dp(10)})
            }
            scroll.addView(container);content.addView(scroll,lp(-1,-1))
        }
    }
}

internal fun MainActivity.showProfile() {
    background {
        val profile = JSONObject(api.api("/auth/me"))
        val subscription = JSONObject(api.api("/billing/subscription"))
        ui {
            featurePage("Профиль")
            val p = activePalette()
            val scroll = ScrollView(this)
            val form = column().apply { setPadding(dp(18), dp(8), dp(18), dp(28)) }

            val email = profile.optString("email")
            val firstName = profile.optString("first_name").trim()
            val tier = subscription.optString("name").ifBlank { subscription.optString("tier", profile.optString("subscription_tier")) }
            val initial = (firstName.firstOrNull() ?: email.firstOrNull() ?: 'B').uppercaseChar().toString()

            // 1. Profile Hero Card (Monogram Avatar + Stolzl Name + Email + Tier Pill + Inline Rename)
            val heroCard = column().apply {
                setPadding(dp(18), dp(18), dp(18), dp(16))
                background = ThemeEngine.cardDrawable(this@showProfile, p, 20, elevated = false)
            }
            val topRow = android.widget.LinearLayout(this).apply {
                orientation = android.widget.LinearLayout.HORIZONTAL
                gravity = android.view.Gravity.CENTER_VERTICAL
            }
            topRow.addView(android.widget.TextView(this).apply {
                text = initial; textSize = 22f; typeface = Fonts.brandMedium(this@showProfile)
                setTextColor(p.onAccent); gravity = android.view.Gravity.CENTER
                background = android.graphics.drawable.GradientDrawable().apply {
                    shape = android.graphics.drawable.GradientDrawable.OVAL; setColor(p.accent)
                }
            }, lp(dp(54), dp(54)).apply { marginEnd = dp(14) })
            val identity = column()
            identity.addView(android.widget.TextView(this).apply {
                text = firstName.ifBlank { "Пользователь" }; textSize = 19f
                typeface = Fonts.brandMedium(this@showProfile); setTextColor(p.ink)
            })
            identity.addView(android.widget.TextView(this).apply {
                text = email; textSize = 13f; typeface = Fonts.body(this@showProfile); setTextColor(p.secondary)
            }, lp().apply { topMargin = dp(2) })
            topRow.addView(identity, lp(0, -2).apply { weight = 1f })
            topRow.addView(android.widget.TextView(this).apply {
                text = "Ваш тариф: $tier"; textSize = 11.5f; typeface = Fonts.bodySemiBold(this@showProfile)
                setTextColor(p.accent); setPadding(dp(10), dp(5), dp(10), dp(5))
                background = ThemeEngine.pillDrawable(this@showProfile, p.accentSoft, p.accent, 0.75f)
            })
            heroCard.addView(topRow, lp().apply { bottomMargin = dp(16) })

            val (box, name) = field("Ваше имя", View.generateViewId(), InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS)
            name.setText(firstName)
            heroCard.addView(box, lp().apply { bottomMargin = dp(10) })
            heroCard.addView(filledButton("Сохранить имя") {
                val value = name.text.toString().trim()
                if (value.isNotBlank()) background {
                    api.request("/auth/profile", "PATCH", JSONObject().put("first_name", value))
                    ui { notice("Имя сохранено") }
                } else box.error = "Введите имя"
            }, lp())
            form.addView(heroCard, lp().apply { bottomMargin = dp(14) })

            // 2. Cabinet / Billing Highlight Card
            fun iconChip(iconRes: Int, tint: Int = p.accent) = android.widget.FrameLayout(this).apply {
                background = android.graphics.drawable.GradientDrawable().apply {
                    setColor(androidx.core.graphics.ColorUtils.setAlphaComponent(tint, if (p.isDark) 38 else 24))
                    cornerRadius = dp(11).toFloat()
                }
                addView(android.widget.ImageView(this@showProfile).apply {
                    setImageResource(iconRes)
                    imageTintList = android.content.res.ColorStateList.valueOf(tint)
                }, android.widget.FrameLayout.LayoutParams(dp(20), dp(20), android.view.Gravity.CENTER))
            }

            fun chevron() = android.widget.TextView(this).apply {
                text = "›"; textSize = 22f; setTextColor(p.muted); setPadding(dp(8), 0, dp(2), 0)
            }

            val billingCard = android.widget.LinearLayout(this).apply {
                orientation = android.widget.LinearLayout.HORIZONTAL; gravity = android.view.Gravity.CENTER_VERTICAL
                setPadding(dp(16), dp(14), dp(14), dp(14))
                background = ThemeEngine.rippleCard(this@showProfile, p, 18, elevated = false)
                isClickable = true; isFocusable = true
                MotionEngine.attachTactilePress(this, 0.98f)
                setOnClickListener { showBilling() }
            }
            billingCard.addView(iconChip(R.drawable.ic_billing), lp(dp(40), dp(40)).apply { marginEnd = dp(14) })
            val bCopy = column()
            bCopy.addView(android.widget.TextView(this).apply {
                text = "Кабинет и тарифы"; textSize = 15f; typeface = Fonts.bodySemiBold(this@showProfile); setTextColor(p.ink)
            })
            bCopy.addView(android.widget.TextView(this).apply {
                text = "$tier · лимиты, остаток и расход"; textSize = 12.5f; typeface = Fonts.body(this@showProfile); setTextColor(p.secondary)
            }, lp().apply { topMargin = dp(2) })
            billingCard.addView(bCopy, lp(0, -2).apply { weight = 1f })
            billingCard.addView(chevron())
            form.addView(billingCard, lp().apply { bottomMargin = dp(14) })

            // 3. Grouped Settings Card with subtle hairline dividers
            val groupCard = column().apply {
                background = ThemeEngine.cardDrawable(this@showProfile, p, 18, elevated = false)
            }
            fun groupRow(iconRes: Int, title: String, subtitle: String, last: Boolean = false, action: () -> Unit) {
                val r = android.widget.LinearLayout(this).apply {
                    orientation = android.widget.LinearLayout.HORIZONTAL; gravity = android.view.Gravity.CENTER_VERTICAL
                    setPadding(dp(16), dp(13), dp(14), dp(13))
                    isClickable = true; isFocusable = true
                    val mask = android.graphics.drawable.GradientDrawable().apply { setColor(android.graphics.Color.WHITE); cornerRadius = dp(16).toFloat() }
                    background = android.graphics.drawable.RippleDrawable(android.content.res.ColorStateList.valueOf(p.ripple), null, mask)
                    setOnClickListener { action() }
                }
                r.addView(iconChip(iconRes, p.secondary), lp(dp(36), dp(36)).apply { marginEnd = dp(14) })
                val c = column()
                c.addView(android.widget.TextView(this).apply {
                    text = title; textSize = 15f; typeface = Fonts.bodyMedium(this@showProfile); setTextColor(p.ink)
                })
                c.addView(android.widget.TextView(this).apply {
                    text = subtitle; textSize = 12f; typeface = Fonts.body(this@showProfile); setTextColor(p.muted)
                })
                r.addView(c, lp(0, -2).apply { weight = 1f })
                r.addView(chevron())
                groupCard.addView(r, lp())
                if (!last) groupCard.addView(View(this).apply {
                    setBackgroundColor(androidx.core.graphics.ColorUtils.setAlphaComponent(p.ink, if (p.isDark) 22 else 16))
                }, lp(-1, maxOf(1, dp(1))).apply { marginStart = dp(66); marginEnd = dp(16) })
            }
            groupRow(R.drawable.ic_palette, "Внешний вид", "Тема и 7 цветовых палитр") { showAppearance() }
            groupRow(R.drawable.ic_spark, "Память", "Что помощник учитывает в ответах") { showMemory() }
            groupRow(R.drawable.ic_mode_document, "Личные инструкции", "Стиль и правила по умолчанию") { showInstructions() }
            groupRow(R.drawable.ic_skills, "Интеграции и навыки", "Skills, Google, MCP и ПК") { showEcosystemHub() }
            groupRow(R.drawable.ic_notification, "Уведомления", "Оповещения о готовых задачах", last = true) { notificationSettings() }
            form.addView(groupCard, lp().apply { bottomMargin = dp(16) })

            // 4. Logout Card
            form.addView(textButton("Выйти из аккаунта") { confirmLogout() }.apply {
                setTextColor(p.error); typeface = Fonts.bodyMedium(this@showProfile); minHeight = dp(50)
                background = ThemeEngine.rippleCard(this@showProfile, p, 16, elevated = false)
            }, lp())

            scroll.addView(form)
            content.addView(scroll, lp(-1, 0).apply { weight = 1f })
            MotionEngine.staggerChildren(form, stepMs = 24L, maxItems = 5)
        }
    }
}
internal fun MainActivity.showMemory() {
    background {
        val memory=JSONObject(api.api("/memory"))
        ui {
            featurePage("Память")
            val scroll=ScrollView(this);val form=column().apply{setPadding(dp(24),dp(24),dp(24),dp(24))}
            form.addView(body("Сведения и предпочтения, которые помощник учитывает в беседах."))
            val enabled=MaterialSwitch(this).apply{text="Использовать память";isChecked=memory.optBoolean("enabled",true);minHeight=dp(56)}
            form.addView(enabled)
            val(box,notes)=field("Память",View.generateViewId(),InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE)
            notes.setSingleLine(false);notes.minLines=5;notes.maxLines=12;notes.setText(memory.optString("notes"));form.addView(box)
            form.addView(filledButton("Сохранить") {
                val text=notes.text.toString();val on=enabled.isChecked
                background{api.request("/memory","PATCH",JSONObject().put("notes",text).put("enabled",on));ui{notice("Память сохранена")}}
            },lp().apply{topMargin=dp(16)})
            scroll.addView(form);content.addView(scroll,lp(-1,-1))
        }
    }
}
internal fun MainActivity.showInstructions() {
    background {
        val data=JSONObject(api.api("/models/prompts"));val prompts=data.optJSONArray("prompts")?:JSONArray()
        ui {
            featurePage("Личные инструкции")
            val scroll=ScrollView(this);val form=column().apply{setPadding(dp(24),dp(24),dp(24),dp(24))}
            form.addView(body("Выберите инструкцию, которую помощник будет учитывать в ответах."))
            for(i in 0 until prompts.length()) {
                val text=prompts.optString(i)
                form.addView(body(text),lp().apply{topMargin=dp(24)})
                form.addView(textButton(if(!data.isNull("active")&&data.optInt("active")==i)"Активна" else "Использовать") {
                    background {api.api("/models/prompts/$i/activate",JSONObject());ui{showInstructions()}}
                })
                form.addView(textButton("Удалить") {
                    MaterialAlertDialogBuilder(this).setTitle("Удалить инструкцию?").setNegativeButton("Отмена",null).setPositiveButton("Удалить"){_,_->background{api.request("/models/prompts/$i","DELETE");ui{showInstructions()}}}.show()
                })
            }
            val(box,edit)=field("Новая инструкция",View.generateViewId(),InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE)
            edit.setSingleLine(false);edit.minLines=3;edit.maxLines=8
            form.addView(box,lp().apply{topMargin=dp(24)})
            form.addView(filledButton("Добавить") {
                val text=edit.text.toString().trim()
                if(text.isNotBlank())background{api.api("/models/prompts",JSONObject().put("prompt",text));ui{showInstructions()}}
                else box.error="Введите инструкцию"
            })
            scroll.addView(form);content.addView(scroll,lp(-1,-1))
        }
    }
}

internal fun MainActivity.handleUpload(uri: Uri) {
    if(uploadBusy)return
    val previous=cid;uploadBusy=true;updateSend();notice("Загружаем файл…")
    background {
        val temporary=File(cacheDir,"upload-${UUID.randomUUID()}")
        try {
            var name="document"
            contentResolver.query(uri,arrayOf(OpenableColumns.DISPLAY_NAME),null,null,null)?.use { if(it.moveToFirst())name=it.getString(0)?:name }
            contentResolver.openInputStream(uri)?.use { input -> temporary.outputStream().use { output ->
                val buffer=ByteArray(32768);var total=0L
                while(true){val n=input.read(buffer);if(n<0)break;total+=n;if(total>32L*1024*1024)error("Можно загрузить файл до 32 МБ");output.write(buffer,0,n)}
            } } ?: error("Не удалось открыть файл")
            val target=if(previous.isEmpty())JSONObject(api.api("/conversations",JSONObject())).getString("id") else previous
            api.upload(temporary,name,contentResolver.getType(uri)?:"application/octet-stream",target)
            ui { if(cid==previous){cid=target;showChat(false)};notice("Файл загружен. Теперь можно задать вопрос.") }
        } finally { temporary.delete();ui {uploadBusy=false;updateSend()} }
    }
}
internal fun MainActivity.showFiles()=showResultsList(false)
internal fun MainActivity.showCanvasResults()=showResultsList(true)
internal fun MainActivity.showLibrary() {
    featurePage("Библиотека файлов")
    val p = activePalette()
    val scroll = ScrollView(this)
    val box = column().apply { setPadding(dp(20), dp(8), dp(20), dp(24)) }
    val filterRow = android.widget.HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false }
    val chipBox = android.widget.LinearLayout(this).apply { orientation = android.widget.LinearLayout.HORIZONTAL; setPadding(dp(20), dp(8), dp(20), dp(8)) }
    filterRow.addView(chipBox)
    content.addView(filterRow, lp())
    scroll.addView(box)
    content.addView(scroll, lp(-1, 0).apply { weight = 1f })

    var entries = emptyList<JSONObject>()
    var activeFilter = "all"
    val filters = listOf("all" to "Все", "doc" to "Документы", "sheet" to "Таблицы", "slide" to "Презентации", "img" to "Изображения")

    fun matches(entry: JSONObject, f: String): Boolean {
        if (f == "all") return true
        val n = entry.optString("name").lowercase()
        val k = entry.optString("kind").lowercase()
        return when (f) {
            "doc" -> n.endsWith(".pdf") || n.endsWith(".docx") || n.endsWith(".doc") || n.endsWith(".txt") || k.contains("doc")
            "sheet" -> n.endsWith(".xlsx") || n.endsWith(".xls") || n.endsWith(".csv") || k.contains("sheet") || k.contains("table")
            "slide" -> n.endsWith(".pptx") || n.endsWith(".ppt") || k.contains("slide")
            "img" -> n.endsWith(".png") || n.endsWith(".jpg") || n.endsWith(".jpeg") || n.endsWith(".webp") || k.contains("image")
            else -> true
        }
    }

    fun render() {
        chipBox.removeAllViews()
        filters.forEach { (id, label) ->
            val sel = id == activeFilter
            val chip = android.widget.TextView(this).apply {
                text = label; textSize = 13f
                typeface = android.graphics.Typeface.create("sans-serif-medium", android.graphics.Typeface.NORMAL)
                setTextColor(if (sel) p.onAccent else p.ink)
                setPadding(dp(14), dp(8), dp(14), dp(8))
                background = if (sel) ThemeEngine.pillDrawable(this@showLibrary, p.accent) else ThemeEngine.pillDrawable(this@showLibrary, p.paper, p.stroke, 1f)
                isClickable = true; isFocusable = true
                setOnClickListener { activeFilter = id; render() }
            }
            chipBox.addView(chip, android.widget.LinearLayout.LayoutParams(-2, -2).apply { marginEnd = dp(6) })
        }
        box.removeAllViews()
        val filtered = entries.filter { matches(it, activeFilter) }
        if (filtered.isEmpty()) { box.addView(emptyState(R.drawable.ic_library, "Файлов пока нет", "Загруженные документы и созданные результаты появятся здесь.")); return }
        filtered.forEach { f ->
            val name = f.optString("name", "Файл")
            val targetCid = f.optString("conversation_id")
            val url = f.optString("download_url")
            val result = NativeResult(url.takeIf { ResultStore.validSource(it) } ?: "conversation-file:$targetCid/$name", name, targetCid)
            val card = column().apply {
                setPadding(dp(14), dp(12), dp(14), dp(12))
                background = ThemeEngine.rippleCard(this@showLibrary, p, 14)
                isClickable = true; isFocusable = true
                MotionEngine.attachTactilePress(this, 0.98f)
                setOnClickListener { openResult(result) }
            }
            card.addView(android.widget.TextView(this@showLibrary).apply {
                text = name; textSize = 15f; setTextColor(p.ink)
                typeface = android.graphics.Typeface.create("sans-serif-medium", android.graphics.Typeface.NORMAL)
            })
            val sub = f.optString("conversation_title").ifBlank { "Беседа" } +
                f.optString("project_name").takeIf { it.isNotBlank() && it != "null" }?.let { " · $it" }.orEmpty()
            card.addView(android.widget.TextView(this@showLibrary).apply { text = sub; textSize = 12f; setTextColor(p.secondary) }, lp().apply { topMargin = dp(2) })
            box.addView(card, lp().apply { bottomMargin = dp(8) })
        }
        MotionEngine.staggerChildren(box, stepMs = 16L, maxItems = 10)
    }

    background {
        try {
            val arr = JSONArray(api.api("/conversations/library?limit=100"))
            entries = (0 until arr.length()).map { arr.getJSONObject(it) }
            ui { render() }
        } catch (e: Exception) {
            ui { box.addView(body(e.message ?: "Не удалось загрузить библиотеку")) }
        }
    }
}
private fun MainActivity.showResultsList(canvasOnly:Boolean) {
    val target=cid
    if(target.isBlank()){notice("Откройте беседу с файлами");return}
    background {
        val files=JSONArray(api.api("/conversations/$target/files"))
        ui {
            featurePage(if(canvasOnly)"Холст результатов" else "Файлы беседы")
            val scroll=ScrollView(this);val form=column().apply{setPadding(dp(24),dp(16),dp(24),dp(24))}
            if(files.length()==0)form.addView(emptyState(R.drawable.ic_mode_document,"Файлов пока нет","Прикрепите документ или создайте результат в этой беседе."))
            for(i in 0 until files.length()) {
                val file=files.getJSONObject(i);val name=file.optString("filename",file.optString("name","Файл"));val url=file.optString("download_url")
                val result=NativeResult(url.takeIf{ResultStore.validSource(it)}?:"conversation-file:$target/$name",name,target)
                if(canvasOnly&&result.kind !in listOf(ResultKind.HTML,ResultKind.IMAGE,ResultKind.PDF,ResultKind.OFFICE))continue
                form.addView(body(name),lp().apply{topMargin=dp(20)})
                form.addView(textButton(if(result.kind==ResultKind.HTML)"Открыть холст" else "Открыть") {openResult(result)})
                form.addView(textButton("Скачать или открыть") {if(url.isNotBlank()&&url!="null")downloadResult(url,name) else notice("Файл пока недоступен")})
            }
            scroll.addView(form);content.addView(scroll,lp(-1,-1))
        }
    }
}
internal fun MainActivity.downloadResult(url: String, name: String, data: JSONObject? = null) {
    notice("Получаем файл…")
    background {
        val folder=File(cacheDir,"exports").apply{mkdirs()}
        val clean=File(name).name.replace(Regex("[^\\p{L}\\p{N}._ -]"),"_").take(120).ifBlank{"result"}
        val file=File(folder,"${UUID.randomUUID()}-$clean")
        if(data!=null)api.download(url,file,data)else ResultStore.load(applicationContext,api,NativeResult(url,name,cid)).copyTo(file,overwrite=true)
        ui {
            MaterialAlertDialogBuilder(this).setTitle(clean).setItems(arrayOf("Сохранить в файлы","Открыть","Поделиться")){_, action ->
                if(action==0)chooseSave(file,clean)
                else {
                    val uri=FileProvider.getUriForFile(this,"$packageName.files",file)
                    val mime=android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(clean.substringAfterLast('.',"").lowercase())?:"application/octet-stream"
                    val intent=if(action==1)Intent(Intent.ACTION_VIEW).setDataAndType(uri,mime) else Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM,uri)
                    intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    runCatching{startActivity(Intent.createChooser(intent,clean))}.onFailure{notice("Нет приложения для открытия. Сохраните файл.")}
                }
            }.setNegativeButton("Закрыть",null).show()
        }
    }
}
internal fun MainActivity.messageActions(row: MainActivity.MessageRow) {
    val options=if(row.fileUrl?.isNotBlank()==true)arrayOf("Скачать файл","Копировать текст") else if(row.role=="assistant")arrayOf("Копировать","Поделиться текстом","Экспорт в Word","Источники","Ход ответа") else arrayOf("Копировать","Поделиться текстом")
    MaterialAlertDialogBuilder(this).setItems(options){_,index ->
        when(options[index]) {
            "Копировать","Копировать текст" -> {(getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText("Bit-Think",row.text));notice("Текст скопирован")}
            "Поделиться текстом" -> startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT,row.text),"Поделиться"))
            "Экспорт в Word" -> downloadResult("/documents/docx","response.docx",JSONObject().put("markdown",row.text))
            "Скачать файл" -> downloadResult(row.fileUrl!!,row.fileName?:"result")
            "Источники" -> showSources(row.sources?:JSONArray())
            "Ход ответа" -> {
                if(row.steps.isEmpty())notice("Для этого ответа нет сохранённых этапов")
                else MaterialAlertDialogBuilder(this).setTitle("Ход ответа").setMessage(row.steps.joinToString("\n\n")).setPositiveButton("Закрыть",null).show()
            }
        }
    }.show()
}
internal fun MainActivity.showSources(sources: JSONArray = searchSources) {
    if (sources.length() == 0) { notice("Для этого ответа нет списка источников"); return }
    val links = mutableListOf<Pair<String, String>>()
    for (i in 0 until sources.length()) {
        val source = sources.getJSONObject(i)
        if (source.optString("url").startsWith("http")) {
            links.add(source.optString("title", source.optString("url")) to source.getString("url"))
        }
        Regex("\\[([^]]+)]\\((https?://[^)\\s]+)\\)").findAll(source.optString("summary")).forEach {
            links.add(it.groupValues[1] to it.groupValues[2])
        }
    }
    if (links.isEmpty()) { notice("Прямые ссылки смотрите в тексте ответа"); return }
    val deduped = links.distinctBy { it.second }
    val p = activePalette()
    val sheet = com.google.android.material.bottomsheet.BottomSheetDialog(this)
    val panel = column().apply { setPadding(dp(18), dp(10), dp(18), dp(22)) }
    val handle = View(this).apply {
        background = android.graphics.drawable.GradientDrawable().apply {
            setColor(p.muted); cornerRadius = dp(4).toFloat()
        }
        alpha = 0.42f
    }
    panel.addView(android.widget.FrameLayout(this).apply {
        addView(handle, android.widget.FrameLayout.LayoutParams(dp(38), dp(4), android.view.Gravity.CENTER))
    }, lp(-1, dp(16)))

    val header = android.widget.LinearLayout(this).apply {
        orientation = android.widget.LinearLayout.HORIZONTAL
        gravity = android.view.Gravity.CENTER_VERTICAL
    }
    header.addView(android.widget.TextView(this).apply {
        text = "Источники (${deduped.size})"
        textSize = 17f; typeface = Fonts.brandMedium(this@showSources)
        setTextColor(p.ink)
    }, lp(0, -2).apply { weight = 1f; marginStart = dp(4) })
    header.addView(android.widget.ImageView(this).apply {
        setImageResource(R.drawable.ic_mode_close)
        imageTintList = android.content.res.ColorStateList.valueOf(p.secondary)
        setPadding(dp(12), dp(12), dp(12), dp(12))
        contentDescription = "Закрыть"; isClickable = true; isFocusable = true
        val mask = android.graphics.drawable.GradientDrawable().apply {
            setColor(android.graphics.Color.WHITE); cornerRadius = dp(999).toFloat()
        }
        background = android.graphics.drawable.RippleDrawable(android.content.res.ColorStateList.valueOf(p.ripple), null, mask)
        setOnClickListener { sheet.dismiss() }
    }, lp(dp(48), dp(48)))
    panel.addView(header, lp().apply { bottomMargin = dp(8) })

    val scroll = ScrollView(this)
    val listBox = column()
    deduped.forEach { (labelText, url) ->
        val host = SiteFavicons.normalizePublicDomain(url) ?: Uri.parse(url).host.orEmpty()
        val card = android.widget.LinearLayout(this).apply {
            orientation = android.widget.LinearLayout.HORIZONTAL
            gravity = android.view.Gravity.CENTER_VERTICAL
            minimumHeight = dp(58)
            setPadding(dp(12), dp(10), dp(12), dp(10))
            background = ThemeEngine.rippleCard(this@showSources, p, 14, elevated = false)
            isClickable = true; isFocusable = true
            MotionEngine.attachTactilePress(this, 0.98f)
            setOnClickListener {
                Haptics.tap(this)
                if (url.startsWith("https://") || url.startsWith("http://")) {
                    runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
                }
                sheet.dismiss()
            }
        }
        card.addView(SiteFavicons.createSiteBadge(this, host, p, sizeDp = 28), lp(dp(28), dp(28)).apply { marginEnd = dp(12) })
        val copyCol = column()
        copyCol.addView(android.widget.TextView(this).apply {
            text = labelText.ifBlank { host }
            textSize = 14.5f; typeface = Fonts.bodySemiBold(this@showSources)
            setTextColor(p.ink); maxLines = 2; ellipsize = android.text.TextUtils.TruncateAt.END
        })
        if (host.isNotBlank()) {
            copyCol.addView(android.widget.TextView(this).apply {
                text = host
                textSize = 12.5f; typeface = Fonts.body(this@showSources)
                setTextColor(p.muted); maxLines = 1; ellipsize = android.text.TextUtils.TruncateAt.END
            }, lp().apply { topMargin = dp(2) })
        }
        card.addView(copyCol, lp(0, -2).apply { weight = 1f; marginEnd = dp(8) })
        card.addView(android.widget.TextView(this).apply {
            text = "›"; textSize = 20f; typeface = Fonts.body(this@showSources)
            setTextColor(p.muted)
        })
        listBox.addView(card, lp().apply { bottomMargin = dp(8) })
    }
    scroll.addView(listBox)
    panel.addView(scroll, lp())
    sheet.setContentView(panel)
    sheet.setOnShowListener {
        sheet.findViewById<android.widget.FrameLayout>(com.google.android.material.R.id.design_bottom_sheet)
            ?.background = ThemeEngine.cardDrawable(this, p, 26, elevated = false)
        LiquidGlass.applyWindowGlassBlur(sheet.window, p, 22)
        sheet.behavior.state = com.google.android.material.bottomsheet.BottomSheetBehavior.STATE_EXPANDED
        sheet.behavior.skipCollapsed = true
        MotionEngine.staggerChildren(listBox, stepMs = 18L, maxItems = 10)
    }
    sheet.show()
}
