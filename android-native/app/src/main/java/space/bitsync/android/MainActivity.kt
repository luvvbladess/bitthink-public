package space.bitsync.android

import android.animation.ValueAnimator
import android.content.Context
import android.content.Intent
import android.graphics.Typeface
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.text.Spanned
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import com.google.android.material.card.MaterialCardView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsAnimationCompat
import androidx.core.widget.doAfterTextChanged
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import androidx.transition.TransitionManager
import com.google.android.material.appbar.MaterialToolbar
import com.google.android.material.button.MaterialButton
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.google.android.material.progressindicator.LinearProgressIndicator
import com.google.android.material.snackbar.Snackbar
import com.google.android.material.textfield.TextInputEditText
import com.google.android.material.textfield.TextInputLayout
import com.google.android.material.transition.MaterialFadeThrough
import com.google.android.material.transition.MaterialSharedAxis
import io.noties.markwon.Markwon
import io.noties.markwon.ext.latex.JLatexMathPlugin
import io.noties.markwon.ext.strikethrough.StrikethroughPlugin
import io.noties.markwon.ext.tables.TablePlugin
import io.noties.markwon.ext.tasklist.TaskListPlugin
import io.noties.markwon.inlineparser.MarkwonInlineParserPlugin
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.Executors

/** Native Material UI; network and Markdown parsing never run on the main thread. */
class MainActivity : AppCompatActivity() {
    internal lateinit var api: ApiSession
    private val io = Executors.newSingleThreadExecutor()
    private val render = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private var markwonCacheKey: String = ""
    private var markwonCache: Markwon? = null
    internal fun currentMarkwon(): Markwon {
        val p = activePalette()
        val key = "${p.id.id}:${p.isDark}"
        val existing = markwonCache
        if (existing != null && markwonCacheKey == key) return existing
        return buildPaletteMarkwon(p).also { markwonCacheKey = key; markwonCache = it }
    }
    internal lateinit var host: FrameLayout
    internal lateinit var drawerLayout: androidx.drawerlayout.widget.DrawerLayout
    internal lateinit var drawerPanel: LinearLayout
    internal var drawerRequest = 0
    internal lateinit var content: LinearLayout
    private var composer: TextInputEditText? = null
    private var composerRow: View? = null
    private var send: MaterialButton? = null
    private var status: TextView? = null
    private var progress: LinearProgressIndicator? = null
    private var list: RecyclerView? = null
    private val rows = mutableListOf<MessageRow>()
    internal var selectedModel = ""
    internal var selectedModelName = "Чат"
    internal var modelButton: MaterialButton? = null
    internal var modeSwitch: SlidingModeSwitch? = null
    internal val activeJobCids = mutableSetOf<String>()
    internal var uploadBusy = false
    private val pendingAttachments = mutableListOf<PendingAttachment>()
    private var attachmentStrip: LinearLayout? = null
    private var voiceController: VoiceController? = null
    private var voiceBar: LinearLayout? = null
    private var voiceWave: VoiceWaveView? = null
    private var voiceTimer: TextView? = null
    private var pendingCameraFile: java.io.File? = null
    private var pendingJoinToken: String? = null
    private var lastPongAt = 0L
    private var pingRunnable: Runnable? = null
    private val expandedReasoning = mutableSetOf<String>()
    private val expandedActivity = mutableSetOf<String>()
    private val animatedRowIds = mutableSetOf<String>()
    private var lastBusyIcon = false
    private var scrollToBottomBtn: MaterialButton? = null
    private var liveReasoning = StringBuilder()
    internal var saveCandidate: java.io.File? = null
    internal var searchSources = JSONArray()
    private var editingResult:NativeResult?=null
    private var permissionThenSubmit=false
    private val notificationPermission=registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        getSharedPreferences("notifications",0).edit().putBoolean("asked",true).apply()
        if(!granted)notice("Уведомления отключены. Ответ останется в беседе.")
        if(permissionThenSubmit){permissionThenSubmit=false;submit()}
    }
    private val resultViewer=registerForActivityResult(ActivityResultContracts.StartActivityForResult()){response->
        if(response.resultCode==RESULT_OK)response.data?.let{data->
            val prompt=data.getStringExtra("edit").orEmpty();val target=data.getStringExtra("conversation").orEmpty()
            if(prompt.isNotBlank()&&target.matches(Regex("[A-Za-z0-9_-]{1,64}"))) {
                val result=NativeResult(data.getStringExtra("source").orEmpty(),data.getStringExtra("name")?:"Результат",target)
                background {ui{if(cid!=target)selectConversation(target,"Bit-Think");editingResult=result;showChat(false);composer?.setText("Измени результат «${result.name}»: $prompt");composer?.requestFocus()}}
            }
        }
    }
    internal fun openResult(result:NativeResult){hideKeyboard();resultViewer.launch(ResultViewerActivity.intent(this,result))}
    internal fun notificationSettings(){
        if(JobNotifications.allowed(this))notice("Уведомления о готовом результате включены")
        else if(android.os.Build.VERSION.SDK_INT>=33)notificationPermission.launch(android.Manifest.permission.POST_NOTIFICATIONS)
        else startActivity(Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(android.provider.Settings.EXTRA_APP_PACKAGE,packageName))
    }
    private val uploadPicker = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> if (uri != null) handleUpload(uri) }
    private val savePicker = registerForActivityResult(ActivityResultContracts.CreateDocument("*/*")) { uri ->
        if (uri != null) saveCandidate?.let { file ->
            background {
                contentResolver.openOutputStream(uri)?.use { output -> file.inputStream().use { it.copyTo(output) } } ?: error("Не удалось сохранить файл")
                ui { notice("Файл сохранён") }
            }
        }
    }
    private val multiUploadPicker = registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris -> uris.forEach { handleUploadTracked(it) } }
    private val imagePicker = registerForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris -> uris.forEach { handleUploadTracked(it) } }
    private val cameraPicker = registerForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        val file = pendingCameraFile; pendingCameraFile = null
        if (ok && file != null && file.exists()) handleUploadTracked(Uri.fromFile(file), file)
    }
    private val micPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) {
            val b = voiceBar; val w = voiceWave; val t = voiceTimer
            if (b != null && w != null && t != null) voiceController?.toggle(b, w, t)
        } else notice("Нужно разрешение на микрофон для голосового ввода")
    }
    internal fun requestMicPermission() { micPermission.launch(android.Manifest.permission.RECORD_AUDIO) }
    internal fun chooseUpload() { if (!uploadBusy) showAttachSheet() }
    internal fun chooseUploadMulti() { if (!uploadBusy) multiUploadPicker.launch(arrayOf("*/*")) }
    internal fun chooseImages() { if (!uploadBusy) imagePicker.launch("image/*") }
    internal fun launchCamera() {
        runCatching {
            val (file, uri) = createCameraCaptureUri()
            pendingCameraFile = file
            cameraPicker.launch(uri)
        }.onFailure { notice("Не удалось открыть камеру") }
    }
    internal fun appendComposerText(text: String) {
        val current = composer?.text?.toString().orEmpty()
        val combined = if (current.isBlank()) text else "$current $text"
        composer?.setText(combined)
        composer?.setSelection(combined.length)
        updateSend()
    }
    internal fun composerTextSet(text: String) { composer?.setText(text); composer?.setSelection(text.length); updateSend() }
    internal fun submitFromEnhancement() { submit() }
    internal fun currentRows(): List<MessageRow> = rows.toList()
    internal fun scrollToMessagePosition(pos: Int) {
        if (pos in rows.indices) {
            followTail = false
            list?.smoothScrollToPosition(pos)
        }
    }
    private fun handleUploadTracked(uri: Uri, directFile: java.io.File? = null) {
        val label = directFile?.name ?: displayNameForUri(uri)
        val item = PendingAttachment(name = label, uploading = true)
        pendingAttachments.add(item)
        attachmentStrip?.let { renderAttachmentStrip(it, pendingAttachments) { refreshAttachmentStrip() } }
        val previous = cid
        uploadBusy = true; updateSend()
        background {
            val temporary = directFile ?: java.io.File(cacheDir, "upload-${UUID.randomUUID()}")
            try {
                if (directFile == null) {
                    contentResolver.openInputStream(uri)?.use { input -> temporary.outputStream().use { output ->
                        val buffer = ByteArray(32768); var total = 0L
                        while (true) { val n = input.read(buffer); if (n < 0) break; total += n; if (total > 32L * 1024 * 1024) error("Можно загрузить файл до 32 МБ"); output.write(buffer, 0, n) }
                    } } ?: error("Не удалось открыть файл")
                }
                val target = if (previous.isEmpty()) JSONObject(api.api("/conversations", JSONObject())).getString("id") else previous
                val mime = if (directFile != null) "image/jpeg" else (contentResolver.getType(uri) ?: "application/octet-stream")
                api.upload(temporary, label, mime, target)
                ui {
                    item.uploading = false; item.done = true
                    if (cid == previous) cid = target
                    refreshAttachmentStrip()
                    notice("Загружен: $label")
                }
            } catch (e: Exception) {
                ui {
                    item.uploading = false; item.error = e.message ?: "Ошибка"
                    refreshAttachmentStrip()
                    notice(e.message ?: "Не удалось загрузить файл")
                }
            } finally {
                if (directFile == null) temporary.delete()
                ui { uploadBusy = pendingAttachments.any { it.uploading }; updateSend() }
            }
        }
    }
    private fun refreshAttachmentStrip() {
        attachmentStrip?.let { renderAttachmentStrip(it, pendingAttachments) { refreshAttachmentStrip() } }
    }
    internal fun chooseSave(file: java.io.File, name: String) { saveCandidate = file; savePicker.launch(name) }
    internal fun regenerate() {
        if(cid.isEmpty() || !ready || busy) { notice("Откройте завершённую беседу"); return }
        socket?.send(JSONObject().put("type","regenerate").put("payload",JSONObject().put("conversation_id",cid).put("request_id",UUID.randomUUID().toString())).toString())
    }
    private var adapter: MessagesAdapter? = null
    internal var cid = ""
    internal var title = "Bit-Think"
    private var page = "login"
    private var ready = false
    private var busy = false
    private var sending = false
    private var active = false
    private var socket: WebSocket? = null
    private var retryCount = 0
    private var epoch = 0
    private var historyVersion = 0
    private var historyLoading = false
    private var liveText = StringBuilder()
    private var liveId: String? = null
    private val liveSteps = mutableListOf<String>()
    private var streamScheduled = false
    private var followTail = true
    private var pending: Pending? = null
    private var backCallback: OnBackPressedCallback? = null
    private val drafts get() = getSharedPreferences("drafts", MODE_PRIVATE)

    data class Pending(val id: String, val cid: String, val text: String, var attempts: Int = 0, val model: String = "",val canvasTarget:String="",val notificationBaseline:ArrayList<String>?=null)
    internal data class MessageRow(
        val id: String, val role: String, var text: String, var rendered: Spanned? = null,
        val fileUrl: String? = null, val fileName: String? = null, var sources: JSONArray? = null,
        var steps: List<String> = emptyList(), var results: List<NativeResult> = emptyList(),
        var reasoning: String = "", var metaText: String = "",
        var activitySteps: List<ActivityStep> = emptyList(),
        var activityDomains: List<String> = emptyList(),
        var blocks: List<AnswerBlock> = emptyList()
    )

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        api = ApiSession(applicationContext)
        saveCandidate = savedInstanceState?.getString("saveFile")?.let { java.io.File(it) }?.takeIf {
            it.exists() && it.canonicalFile.parentFile == java.io.File(cacheDir,"exports").canonicalFile
        }
        cid = savedInstanceState?.getString("cid").orEmpty()
        intent.getStringExtra("open_conversation")?.takeIf{it.matches(Regex("[A-Za-z0-9_-]{1,64}"))}?.let{cid=it}
        extractDeepLink(intent)
        savedInstanceState?.getString("editingSource")?.let{editingResult=NativeResult(it,savedInstanceState.getString("editingName")?:"Результат",cid)}
        title = savedInstanceState?.getString("title") ?: "Bit-Think"
        page = savedInstanceState?.getString("page") ?: "login"
        val p = activePalette()
        ThemeEngine.applySystemBars(this, p)
        host = FrameLayout(this).apply { background = ThemeEngine.bgDrawable(p) }
        drawerLayout = androidx.drawerlayout.widget.DrawerLayout(this).apply {
            setScrimColor(p.scrim);drawerElevation=0f
        }
        drawerPanel = column().apply { background = ThemeEngine.glassSidebar(this@MainActivity, p) }
        drawerLayout.addView(host,androidx.drawerlayout.widget.DrawerLayout.LayoutParams(-1,-1))
        val drawerWidth=minOf(dp(320),(resources.displayMetrics.widthPixels*.87f).toInt())
        drawerLayout.addView(drawerPanel,androidx.drawerlayout.widget.DrawerLayout.LayoutParams(drawerWidth,-1).apply{gravity=androidx.core.view.GravityCompat.START})
        drawerLayout.setDrawerLockMode(androidx.drawerlayout.widget.DrawerLayout.LOCK_MODE_LOCKED_CLOSED)
        drawerLayout.addDrawerListener(object:androidx.drawerlayout.widget.DrawerLayout.SimpleDrawerListener(){
            override fun onDrawerOpened(drawerView:View){backCallback?.isEnabled=true}
            override fun onDrawerClosed(drawerView:View){backCallback?.isEnabled=page!="chat"&&page!="login"}
        })
        ViewCompat.setOnApplyWindowInsetsListener(drawerPanel){v,insets->
            val bars=insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            v.setPadding(bars.left,bars.top,bars.right,bars.bottom);insets
        }
        setContentView(drawerLayout)
        ViewCompat.setOnApplyWindowInsetsListener(host) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
            if (::content.isInitialized && v.width > 0) {
                val available = (v.width - bars.left - bars.right).coerceAtLeast(1)
                content.layoutParams = (content.layoutParams as FrameLayout.LayoutParams).apply { width = minOf(available, dp(840)) }
            }
            insets
        }
        ViewCompat.setWindowInsetsAnimationCallback(host, object : WindowInsetsAnimationCompat.Callback(DISPATCH_MODE_CONTINUE_ON_SUBTREE) {
            private var initialY = 0
            private var delta = 0f
            private var moving: View? = null
            override fun onPrepare(animation: WindowInsetsAnimationCompat) {
                if (animation.typeMask and WindowInsetsCompat.Type.ime() == 0) return
                moving = composerRow
                val location = IntArray(2); moving?.getLocationInWindow(location); initialY = location[1]
            }
            override fun onStart(animation: WindowInsetsAnimationCompat, bounds: WindowInsetsAnimationCompat.BoundsCompat): WindowInsetsAnimationCompat.BoundsCompat {
                if (animation.typeMask and WindowInsetsCompat.Type.ime() != 0 && ValueAnimator.areAnimatorsEnabled()) {
                    val location = IntArray(2); moving?.getLocationInWindow(location)
                    delta = (initialY - location[1]).toFloat(); moving?.translationY = delta
                }
                return bounds
            }
            override fun onProgress(insets: WindowInsetsCompat, runningAnimations: MutableList<WindowInsetsAnimationCompat>): WindowInsetsCompat {
                val ime = runningAnimations.firstOrNull { it.typeMask and WindowInsetsCompat.Type.ime() != 0 }
                if (ime != null && ValueAnimator.areAnimatorsEnabled()) moving?.translationY = delta * (1 - ime.interpolatedFraction)
                return insets
            }
            override fun onEnd(animation: WindowInsetsAnimationCompat) {
                if (animation.typeMask and WindowInsetsCompat.Type.ime() == 0) return
                moving?.translationY = 0f; moving = null; delta = 0f
            }
        })
        backCallback = object : OnBackPressedCallback(false) {
            override fun handleOnBackPressed() {
                if(drawerLayout.isDrawerOpen(androidx.core.view.GravityCompat.START))drawerLayout.closeDrawer(androidx.core.view.GravityCompat.START,ValueAnimator.areAnimatorsEnabled()) else showChat()
            }
        }.also { onBackPressedDispatcher.addCallback(this, it) }
        // Keystore can touch disk; let the system draw the first frame first.
        showLoading()
        background {
            api.restore()
            ui {
                if (api.access.isEmpty()) showLogin(false)
                else {
                    if (page == "conversations") showConversations(false) else showChat(false)
                    connect()
                    pendingJoinToken?.let { t -> pendingJoinToken = null; handleJoinDeepLink(t) }
                }
            }
        }
    }

    internal fun color(id: Int) = ContextCompat.getColor(this, id)
    internal fun dp(value: Int) = (resources.displayMetrics.density * value).toInt()
    internal fun lp(width: Int = -1, height: Int = -2) = LinearLayout.LayoutParams(width, height)
    internal fun column() = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
    internal fun label(value: String, appearance: Int, secondary: Boolean = false) = TextView(this).apply {
        text = value; setTextAppearance(appearance)
        setTextColor(color(if (secondary) R.color.on_surface_variant else R.color.on_surface))
    }
    internal fun body(value: String) = label(value, com.google.android.material.R.style.TextAppearance_Material3_BodyLarge, true)
    internal fun ui(task: () -> Unit) { runOnUiThread { if (!isDestroyed && !isFinishing) task() } }
    internal fun background(task: () -> Unit) {
        if (io.isShutdown) return
        io.execute { try { task() } catch (e: Exception) { ui { notice(e.message ?: "Не удалось подключиться. Повторите попытку.") } } }
    }
    internal fun notice(message: String) {
        Snackbar.make(host, message, Snackbar.LENGTH_LONG).setTextMaxLines(4).show()
    }
    private fun showLoading() {
        val loading = column().apply { gravity = Gravity.CENTER; setPadding(dp(24), dp(24), dp(24), dp(24)) }
        loading.addView(label("Bit-Think", com.google.android.material.R.style.TextAppearance_Material3_HeadlineMedium))
        loading.addView(LinearProgressIndicator(this).apply { isIndeterminate = true }, lp(dp(160), dp(4)).apply { topMargin = dp(24) })
        host.addView(loading, FrameLayout.LayoutParams(-1, -1))
    }
    internal fun screen(name: String, animate: Boolean) {
        val prevPage = page
        composerRow?.translationY = 0f
        composer = null; composerRow = null; send = null; status = null; progress = null; list = null; adapter = null
        modeSwitch = null; attachmentStrip = null; voiceBar = null; voiceWave = null; voiceTimer = null; scrollToBottomBtn = null
        page = name
        val p = activePalette()
        ThemeEngine.applySystemBars(this, p)
        host.background = ThemeEngine.bgDrawable(p)
        drawerPanel.background = ThemeEngine.glassSidebar(this, p)
        drawerLayout.setDrawerLockMode(if(name=="chat")androidx.drawerlayout.widget.DrawerLayout.LOCK_MODE_UNLOCKED else androidx.drawerlayout.widget.DrawerLayout.LOCK_MODE_LOCKED_CLOSED)
        TransitionManager.endTransitions(host)
        if (animate && MotionEngine.animationsEnabled() && host.isLaidOut) {
            val transition: androidx.transition.Transition = when {
                name == "workspace" && prevPage != "workspace" -> MaterialSharedAxis(MaterialSharedAxis.X, true).apply { duration = 220L }
                prevPage == "workspace" && name == "chat" -> MaterialSharedAxis(MaterialSharedAxis.X, false).apply { duration = 200L }
                else -> MaterialFadeThrough().apply { duration = 180L }
            }
            TransitionManager.beginDelayedTransition(host, transition)
        }
        host.removeAllViews(); content = column()
        val width = minOf(resources.displayMetrics.widthPixels, dp(840))
        host.addView(content, FrameLayout.LayoutParams(width, -1, Gravity.CENTER_HORIZONTAL))
        ViewCompat.requestApplyInsets(host)
        backCallback?.isEnabled = name != "login" && name != "chat"
    }
    internal fun toolbar(value: String, back: Boolean = false): MaterialToolbar {
        val p = activePalette()
        return MaterialToolbar(this).apply {
            title = value; setTitleTextColor(p.ink); minimumHeight = dp(60)
            setBackgroundColor(android.graphics.Color.TRANSPARENT)
            setNavigationIcon(if (back) R.drawable.ic_back else R.drawable.ic_menu)
            setNavigationIconTint(p.ink)
            navigationContentDescription = if (back) "Вернуться в чат" else "Открыть беседы"
            setNavigationOnClickListener { hideKeyboard(); if (back) showChat() else showConversations() }
            for (i in 0 until childCount) (getChildAt(i) as? TextView)?.let { tv ->
                tv.typeface = Fonts.brandMedium(this@MainActivity)
                tv.textSize = 18f
            }
        }.also { content.addView(it, lp()) }
    }
    internal fun filledButton(value: String, action: () -> Unit) = MaterialButton(this).apply {
        val p = activePalette()
        text = value; minHeight = dp(52); cornerRadius = dp(14)
        typeface = Fonts.bodySemiBold(this@MainActivity); isAllCaps = false; textSize = 15f
        backgroundTintList = android.content.res.ColorStateList.valueOf(p.accent)
        setTextColor(p.onAccent)
        MotionEngine.attachTactilePress(this, 0.97f)
        setOnClickListener { action() }
    }
    internal fun textButton(value: String, action: () -> Unit) = MaterialButton(this, null, com.google.android.material.R.attr.borderlessButtonStyle).apply {
        text = value; minHeight = dp(48); isAllCaps = false
        typeface = Fonts.bodyMedium(this@MainActivity)
        setOnClickListener { action() }
    }
    internal fun field(value: String, idValue: Int, type: Int): Pair<TextInputLayout, TextInputEditText> {
        val p = activePalette()
        val r = dp(14).toFloat()
        val softFill = androidx.core.graphics.ColorUtils.setAlphaComponent(p.ink, if (p.isDark) 20 else 12)
        val layout = TextInputLayout(this, null, com.google.android.material.R.attr.textInputFilledStyle).apply {
            hint = value
            boxBackgroundMode = TextInputLayout.BOX_BACKGROUND_FILLED
            boxBackgroundColor = softFill
            boxStrokeWidth = 0
            boxStrokeWidthFocused = dp(1)
            boxStrokeColor = p.accent
            setBoxCornerRadii(r, r, r, r)
            hintTextColor = android.content.res.ColorStateList.valueOf(p.accent)
            defaultHintTextColor = android.content.res.ColorStateList.valueOf(p.muted)
        }
        val edit = TextInputEditText(layout.context).apply {
            id = idValue; inputType = type; minHeight = dp(54); setSingleLine(true)
            textSize = 15f; typeface = Fonts.body(this@MainActivity)
            setTextColor(p.ink)
            background = null
        }
        layout.addView(edit, lp())
        return layout to edit
    }
    private fun showLogin(animate: Boolean = true) = showLogin(animate, false)
    private fun showLogin(animate: Boolean, registerMode: Boolean) {
        screen("login", animate)
        val p = activePalette()
        val scroller = ScrollView(this).apply { isFillViewport = true }
        val outer = column().apply {
            setPadding(dp(20), dp(36), dp(20), dp(28))
            gravity = Gravity.CENTER
        }
        val glassCard = LiquidGlassView(this, GlassVariant.CARD, radiusDp = 24f)
        glassCard.backdropTarget = null
        val form = column().apply { setPadding(dp(26), dp(32), dp(26), dp(28)) }

        // Centered brand emblem
        form.addView(android.widget.ImageView(this).apply {
            setImageResource(R.drawable.ic_brand)
            imageTintList = android.content.res.ColorStateList.valueOf(p.accent)
            contentDescription = "Bit-Think"
        }, lp(dp(40), dp(40)).apply { gravity = Gravity.CENTER_HORIZONTAL; bottomMargin = dp(18) })

        // Stolzl headline matching LoginPage.tsx
        form.addView(TextView(this).apply {
            text = if (registerMode) "Создать аккаунт" else "С возвращением"
            textSize = 26f
            letterSpacing = -0.025f
            gravity = Gravity.CENTER
            typeface = Fonts.brandMedium(this@MainActivity)
            setTextColor(p.ink)
        }, lp())
        form.addView(TextView(this).apply {
            text = if (registerMode) "Создайте аккаунт, чтобы начать беседу." else "Войдите, чтобы продолжить работу с Bit-Think."
            textSize = 14f
            gravity = Gravity.CENTER
            setLineSpacing(dp(2).toFloat(), 1.15f)
            typeface = Fonts.body(this@MainActivity)
            setTextColor(p.secondary)
        }, lp().apply { topMargin = dp(8); bottomMargin = dp(28) })

        val namePair = if (registerMode) field("Имя", View.generateViewId(), InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS) else null
        namePair?.let { form.addView(it.first, lp().apply { bottomMargin = dp(14) }) }
        val (emailBox, email) = field("Email", R.id.email, InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS)
        val (passwordBox, password) = field("Пароль", R.id.password, InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD)
        email.setAutofillHints(View.AUTOFILL_HINT_USERNAME); password.setAutofillHints(View.AUTOFILL_HINT_PASSWORD)
        email.imeOptions = EditorInfo.IME_ACTION_NEXT; password.imeOptions = EditorInfo.IME_ACTION_DONE
        passwordBox.endIconMode = TextInputLayout.END_ICON_PASSWORD_TOGGLE
        passwordBox.setEndIconTintList(android.content.res.ColorStateList.valueOf(p.secondary))
        form.addView(emailBox, lp().apply { bottomMargin = dp(14) })
        form.addView(passwordBox, lp().apply { bottomMargin = dp(18) })
        val error = TextView(this).apply {
            text = ""; textSize = 13f; typeface = Fonts.body(this@MainActivity)
            setTextColor(p.error); visibility = View.GONE; accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
            setPadding(dp(4), 0, dp(4), dp(12))
        }
        form.addView(error, lp())
        val loginProgress = LinearProgressIndicator(this).apply {
            isIndeterminate = true; visibility = View.INVISIBLE
            setIndicatorColor(p.accent); trackColor = p.surface
        }
        lateinit var login: MaterialButton
        val attempt = {
            emailBox.error = if (email.text.isNullOrBlank()) "Введите почту" else null
            passwordBox.error = when {
                password.text.isNullOrBlank() -> "Введите пароль"
                registerMode && password.text.toString().length < 6 -> "Минимум 6 символов"
                else -> null
            }
            if (emailBox.error == null && passwordBox.error == null && login.isEnabled) {
                val address = email.text.toString().trim(); val secret = password.text.toString()
                val fname = namePair?.second?.text?.toString()?.trim().orEmpty()
                login.isEnabled = false; login.text = if (registerMode) "Создаём…" else "Входим…"; loginProgress.visibility = View.VISIBLE; error.visibility = View.GONE
                hideKeyboard()
                background {
                    try {
                        if (registerMode) api.register(address, secret, fname) else api.login(address, secret)
                        ui {
                            showChat(); connect()
                            pendingJoinToken?.let { t -> pendingJoinToken = null; handleJoinDeepLink(t) }
                        }
                    }
                    catch (e: Exception) { ui { error.text = e.message ?: "Не удалось выполнить вход"; error.visibility = View.VISIBLE } }
                    finally { ui { login.isEnabled = true; login.text = if (registerMode) "Создать аккаунт" else "Войти"; loginProgress.visibility = View.INVISIBLE } }
                }
            }
        }
        login = filledButton(if (registerMode) "Зарегистрироваться" else "Войти", attempt)
        form.addView(login, lp())
        form.addView(loginProgress, lp(-1, dp(3)).apply { topMargin = dp(8) })
        form.addView(textButton(if (registerMode) "Уже есть аккаунт? Войти" else "Нет аккаунта? Зарегистрироваться") { showLogin(true, !registerMode) }.apply {
            setTextColor(p.accent); textSize = 14f; gravity = Gravity.CENTER
        }, lp().apply { topMargin = dp(10) })
        glassCard.addView(form, FrameLayout.LayoutParams(-1, -2))
        outer.addView(glassCard, lp(minOf(resources.displayMetrics.widthPixels - dp(40), dp(420)), -2))
        outer.addView(textButton("Конфиденциальность") { openPrivacy() }.apply {
            setTextColor(p.muted); textSize = 12f
        }, lp(-2, -2).apply { topMargin = dp(18) })
        password.setOnEditorActionListener { _, action, _ -> if (action == EditorInfo.IME_ACTION_DONE) { attempt(); true } else false }
        email.doAfterTextChanged { emailBox.error = null }; password.doAfterTextChanged { passwordBox.error = null }
        scroller.addView(outer, ViewGroup.LayoutParams(-1, -1))
        content.addView(scroller, lp(-1, -1))
        MotionEngine.animateReveal(glassCard, durationMs = 260L, offsetDp = 14f)
    }

    internal fun showChat(animate: Boolean = true) {
        screen("chat", animate)
        val p = activePalette()

        // Full-bleed stage so scrolling chat glides cleanly underneath floating Liquid Glass bars
        val chatStage = FrameLayout(this)
        val chatBackdrop = FrameLayout(this).apply { background = ThemeEngine.bgDrawable(p) }

        val listView = RecyclerView(this).apply {
            id = R.id.message_list; layoutManager = LinearLayoutManager(this@MainActivity)
            itemAnimator = null // Repeated token updates must not start change animations.
            clipToPadding = false
            setPadding(dp(20), dp(74), dp(20), dp(146))
            addOnScrollListener(object : RecyclerView.OnScrollListener() {
                override fun onScrolled(rv: RecyclerView, dx: Int, dy: Int) {
                    val atBottom = !rv.canScrollVertically(1)
                    if (rv.scrollState != RecyclerView.SCROLL_STATE_IDLE) {
                        if (dy < 0) followTail = false
                        if (atBottom) followTail = true
                    }
                    updateScrollButton(!atBottom && rows.size > 3)
                }
            })
        }
        list = listView
        chatBackdrop.addView(listView, FrameLayout.LayoutParams(-1, -1))
        chatStage.addView(chatBackdrop, FrameLayout.LayoutParams(-1, -1))
        adapter = MessagesAdapter().also { listView.adapter = it }

        // ONE single airy responsive floating top bar: [≡]  [Чат | Оркестратор]  [+] ([⋮] when chat open)
        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(12), dp(8), dp(12), dp(4))
        }
        val glassControls = mutableListOf<LiquidGlassView>()

        val topBtnSize = if (cid.isNotEmpty()) 44 else 46
        fun floatingIconBtn(iconRes: Int, desc: String, onClick: (View) -> Unit): LiquidGlassView {
            val wrap = LiquidGlassView(this, GlassVariant.PILL, radiusDp = 999f)
            val btn = android.widget.ImageButton(this).apply {
                setImageResource(iconRes)
                imageTintList = android.content.res.ColorStateList.valueOf(p.ink)
                background = null
                contentDescription = desc
                setPadding(dp(11), dp(11), dp(11), dp(11))
                scaleType = android.widget.ImageView.ScaleType.FIT_CENTER
                MotionEngine.attachTactilePress(wrap, 0.92f)
                setOnClickListener { onClick(wrap) }
            }
            wrap.addView(btn, FrameLayout.LayoutParams(dp(topBtnSize), dp(topBtnSize), Gravity.CENTER))
            glassControls.add(wrap)
            return wrap
        }

        val menuWrap = floatingIconBtn(R.drawable.ic_menu, "Открыть беседы") { hideKeyboard(); showConversations() }
        topBar.addView(menuWrap, lp(dp(topBtnSize), dp(topBtnSize)).apply { marginEnd = dp(6) })

        val switchGlass = LiquidGlassView(this, GlassVariant.PILL, radiusDp = 999f)
        modeSwitch = SlidingModeSwitch(this, "Чат", "Оркестратор", isOrchestratorMode(selectedModel)) { isRight ->
            val targetModel = if (isRight) "director" else "auto"
            val targetName = if (isRight) "Общий" else "Чат"
            background {
                try {
                    api.api("/models/select", JSONObject().put("model", targetModel))
                    ui { selectedModel = targetModel; selectedModelName = targetName; syncComposerModeButton() }
                } catch (e: Exception) {
                    ui { modeSwitch?.setSelected(!isRight, notify = false); notice(e.message ?: "Не удалось переключить режим") }
                }
            }
        }.apply {
            background = null
            LiquidGlass.applyGlassShadow(this, p, 0f)
        }.also {
            switchGlass.addView(it, FrameLayout.LayoutParams(-1, -1))
        }
        glassControls.add(switchGlass)
        topBar.addView(switchGlass, LinearLayout.LayoutParams(0, dp(topBtnSize), 1f).apply { marginEnd = dp(6) })

        val newBtn = floatingIconBtn(R.drawable.ic_add, "Новая беседа") { selectConversation("", "Bit-Think") }
        topBar.addView(newBtn, lp(dp(topBtnSize), dp(topBtnSize)))

        if (cid.isNotEmpty()) {
            val moreBtn = floatingIconBtn(R.drawable.ic_reply_more, "Меню беседы") { anchor ->
                val popup = androidx.appcompat.widget.PopupMenu(this, anchor)
                listOf(
                    "Поделиться беседой",
                    "Между собой",
                    "Холст результатов",
                    "Файлы беседы",
                    "Навигация по беседе",
                    "Повторить ответ"
                ).forEach { popup.menu.add(it) }
                popup.setOnMenuItemClickListener { item ->
                    when (item.title.toString()) {
                        "Поделиться беседой" -> showShareDialog()
                        "Между собой" -> showRoomChat()
                        "Холст результатов" -> showCanvasResults()
                        "Файлы беседы" -> showFiles()
                        "Навигация по беседе" -> showDialogueJump()
                        "Повторить ответ" -> regenerate()
                    }; true
                }
                popup.show()
            }
            topBar.addView(moreBtn, lp(dp(topBtnSize), dp(topBtnSize)).apply { marginStart = dp(6) })
        }

        val topColumn = column()
        topColumn.addView(topBar, lp())
        status = TextView(this).apply {
            text = if (ready) "" else "Подключение…"; textSize = 12f
            typeface = Fonts.bodyMedium(this@MainActivity); setTextColor(p.secondary)
            gravity = Gravity.CENTER; setPadding(dp(14), dp(4), dp(14), dp(4))
            visibility = View.GONE
            background = ThemeEngine.pillDrawable(this@MainActivity, androidx.core.graphics.ColorUtils.setAlphaComponent(p.paper, 220), p.stroke, 0.75f)
        }.also { topColumn.addView(it, lp(-2, -2).apply { gravity = Gravity.CENTER_HORIZONTAL; topMargin = dp(4) }) }
        progress = null
        chatStage.addView(topColumn, FrameLayout.LayoutParams(-1, -2, Gravity.TOP))

        // Floating bottom composer dock with real GPU Liquid Glass backdrop blur + AGSL refraction
        val row = column().apply { setPadding(dp(14), dp(4), dp(14), dp(10)) }
        composerRow = row

        val scrollDrop = LiquidGlassView(this, GlassVariant.PILL, radiusDp = 999f).apply {
            visibility = View.GONE; alpha = 0f
        }
        val scrollArrow = MaterialButton(this, null, com.google.android.material.R.attr.borderlessButtonStyle).apply {
            text = ""
            icon = ContextCompat.getDrawable(this@MainActivity, R.drawable.ic_chevron_down)
            iconTint = android.content.res.ColorStateList.valueOf(p.ink)
            iconSize = dp(22); iconPadding = 0; iconGravity = MaterialButton.ICON_GRAVITY_TEXT_START
            background = null; contentDescription = "Вниз к последнему сообщению"
            minWidth = dp(48); minimumWidth = dp(48); minHeight = dp(48); setPadding(0, 0, 0, 0)
            MotionEngine.attachTactilePress(scrollDrop, 0.90f)
            setOnClickListener {
                followTail = true
                if (rows.isNotEmpty()) list?.smoothScrollToPosition(rows.lastIndex)
                updateScrollButton(false)
            }
        }
        scrollDrop.addView(scrollArrow, FrameLayout.LayoutParams(dp(48), dp(48), Gravity.CENTER))
        scrollToBottomBtn = scrollArrow
        row.addView(scrollDrop, lp(dp(48), dp(48)).apply { gravity = Gravity.CENTER_HORIZONTAL; bottomMargin = dp(8) })
        // Keep scrollToBottomBtn animating its glass container cleanly
        scrollDrop.tag = "scroll-drop"
        glassControls.add(scrollDrop)

        attachmentStrip = column().apply { visibility = View.GONE }.also { row.addView(it, lp()) }
        refreshAttachmentStrip()

        val cardGlass = LiquidGlassView(this, GlassVariant.PILL, radiusDp = 26f)
        val inputGroup = column().apply { setPadding(dp(14), dp(8), dp(10), dp(6)) }
        editingResult?.takeIf { it.conversation == cid }?.let { result ->
            inputGroup.addView(textButton("Правка: ${result.name} · отменить") { editingResult = null; saveDraft(); showChat(false) }.apply { maxLines = 1; ellipsize = android.text.TextUtils.TruncateAt.END }, lp())
        }
        if (voiceController == null) voiceController = VoiceController(this)
        val vBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(8), dp(6), dp(8), dp(6)); visibility = View.GONE
            background = ThemeEngine.cardDrawable(this@MainActivity, p, 14, elevated = true)
        }
        val vWave = VoiceWaveView(this)
        val vTimer = TextView(this).apply { text = "00:00"; textSize = 13f; typeface = Fonts.bodyMedium(this@MainActivity); setTextColor(p.ink); setPadding(dp(10), 0, dp(10), 0) }
        vBar.addView(vWave, lp(dp(44), dp(24)))
        vBar.addView(vTimer, lp(0, -2).apply { weight = 1f })
        vBar.addView(textButton("Отмена") { voiceController?.cancel(vBar) }.apply { setTextColor(p.error); minHeight = dp(48) })
        vBar.addView(textButton("Готово") { voiceController?.toggle(vBar, vWave, vTimer) }.apply { setTextColor(p.accent); minHeight = dp(48) })
        voiceBar = vBar; voiceWave = vWave; voiceTimer = vTimer
        inputGroup.addView(vBar, lp().apply { bottomMargin = dp(6) })

        val edit = TextInputEditText(this).apply {
            id = R.id.composer; background = null
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            minHeight = dp(44); setPadding(dp(4), dp(6), dp(4), dp(6))
            textSize = 16f; typeface = Fonts.body(this@MainActivity)
            setTextColor(p.ink); setHintTextColor(p.muted)
            if (p.isGlass) setShadowLayer(dp(2).toFloat(), 0f, 0.5f * resources.displayMetrics.density, if (p.isDark) 0x88000000.toInt() else 0x77FFFFFF)
        }
        edit.apply {
            hint = "Спросите что угодно…"; setSingleLine(false); maxLines = 5
            imeOptions = EditorInfo.IME_FLAG_NO_ENTER_ACTION
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
            setText(drafts.getString(cid, "")); doAfterTextChanged { updateSend() }
            setOnFocusChangeListener { _, hasFocus -> cardGlass.setFocused(hasFocus) }
        }
        composer = edit
        inputGroup.addView(edit, lp())

        // Clean uncluttered action row — NO duplicate "Чат / Оркестратор" label at bottom!
        val actions = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
        actions.addView(textButton("") { chooseUpload() }.apply {
            icon = ContextCompat.getDrawable(this@MainActivity, R.drawable.ic_attach)
            iconTint = android.content.res.ColorStateList.valueOf(p.ink)
            iconSize = dp(20); iconPadding = 0; iconGravity = MaterialButton.ICON_GRAVITY_TEXT_START
            backgroundTintList = android.content.res.ColorStateList.valueOf(
                androidx.core.graphics.ColorUtils.setAlphaComponent(p.ink, if (p.isDark) 22 else 12)
            )
            cornerRadius = dp(24)
            minimumWidth = dp(48); minWidth = dp(48); minHeight = dp(48); setPadding(0, 0, 0, 0)
            insetTop = 0; insetBottom = 0
            contentDescription = "Прикрепить файл или фото"
            MotionEngine.attachTactilePress(this, 0.92f)
        }, lp(dp(48), dp(48)).apply { marginEnd = dp(4) })

        modelButton = textButton("") { showModels() }.apply {
            icon = ContextCompat.getDrawable(this@MainActivity, R.drawable.ic_spark)
            iconTint = android.content.res.ColorStateList.valueOf(p.secondary)
            iconSize = dp(20); iconPadding = dp(5); iconGravity = MaterialButton.ICON_GRAVITY_TEXT_START
            minimumWidth = dp(48); minWidth = dp(48); minHeight = dp(48); maxLines = 1; ellipsize = android.text.TextUtils.TruncateAt.END
            gravity = Gravity.START or Gravity.CENTER_VERTICAL
            setPadding(dp(10), 0, dp(10), 0); setTextColor(p.secondary)
            insetTop = 0; insetBottom = 0
            contentDescription = "Параметры модели и рассуждений"
            MotionEngine.attachTactilePress(this, 0.94f)
        }.also { actions.addView(it, lp(0, dp(48)).apply { weight = 1f }) }

        actions.addView(textButton("") { voiceController?.toggle(vBar, vWave, vTimer) }.apply {
            icon = ContextCompat.getDrawable(this@MainActivity, R.drawable.ic_mic)
            iconTint = android.content.res.ColorStateList.valueOf(p.secondary)
            iconSize = dp(21); iconPadding = 0; iconGravity = MaterialButton.ICON_GRAVITY_TEXT_START
            minimumWidth = dp(48); minWidth = dp(48); minHeight = dp(48); setPadding(0, 0, 0, 0)
            insetTop = 0; insetBottom = 0
            contentDescription = "Голосовой ввод"
            MotionEngine.attachTactilePress(this, 0.92f)
        }, lp(dp(48), dp(48)))

        send = MaterialButton(this, null, com.google.android.material.R.attr.materialIconButtonFilledStyle).apply {
            icon = ContextCompat.getDrawable(this@MainActivity, if (busy) R.drawable.ic_stop else R.drawable.ic_send)
            backgroundTintList = android.content.res.ColorStateList.valueOf(p.accent)
            iconTint = android.content.res.ColorStateList.valueOf(p.onAccent)
            iconSize = dp(20); iconGravity = MaterialButton.ICON_GRAVITY_TEXT_START; iconPadding = 0; text = ""
            cornerRadius = dp(24); insetTop = 0; insetBottom = 0
            contentDescription = if (busy) "Остановить ответ" else "Отправить сообщение"
            minWidth = dp(48); minimumWidth = dp(48); minHeight = dp(48)
            MotionEngine.attachTactilePress(this, 0.92f)
            setOnClickListener { if (busy) stopAnswer() else submit() }
        }.also { actions.addView(it, lp(dp(48), dp(48)).apply { marginStart = dp(4) }) }

        inputGroup.addView(actions, lp())
        cardGlass.addView(inputGroup, FrameLayout.LayoutParams(-1, -2))
        glassControls.add(cardGlass)
        row.addView(cardGlass, lp())

        chatStage.addView(row, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM))
        content.addView(chatStage, lp(-1, -1))

        // Bind ALL floating Liquid Glass islands to the live scrollable chat backdrop
        glassControls.forEach { it.bindToBackdrop(chatBackdrop, listView) }

        if (cid.isEmpty()) welcome() else { rows.clear(); adapter?.notifyDataSetChanged(); loadHistory() }
        updateSend()
        if (api.access.isNotEmpty()) background { runCatching { JSONObject(api.api("/models")) }.getOrNull()?.let { models -> ui {
            selectedModel = models.optString("selected"); selectedModelName = models.optString("selectedName", "Чат")
            modeSwitch?.setSelected(isOrchestratorMode(selectedModel), notify = false, animate = false)
            syncComposerModeButton()
        } } }
        syncComposerModeButton()
    }
    internal fun syncComposerModeButton() {
        val btn = modelButton ?: return
        val p = activePalette()
        val orch = isOrchestratorMode(selectedModel)
        if (orch) {
            val iconRes = when (selectedModel) {
                "scientist" -> R.drawable.ic_mode_research
                "turbo-smart" -> R.drawable.ic_code
                "docgen" -> R.drawable.ic_mode_document
                else -> R.drawable.ic_mode_desktop
            }
            btn.icon = ContextCompat.getDrawable(this, iconRes)
            btn.iconTint = android.content.res.ColorStateList.valueOf(p.accent)
            btn.text = orchestratorProfileLabel(selectedModel)
            btn.setTextColor(p.accent)
            btn.contentDescription = "Профиль Оркестратора: ${btn.text}"
        } else {
            btn.icon = ContextCompat.getDrawable(this, R.drawable.ic_spark)
            btn.iconTint = android.content.res.ColorStateList.valueOf(p.secondary)
            btn.text = ""
            btn.setTextColor(p.secondary)
            btn.contentDescription = "Настройки ответа"
        }
    }
    private fun welcome() {
        busy = false; historyLoading = false; liveId = null; liveText.clear(); liveReasoning.clear(); rows.clear();searchSources=JSONArray()
        rows.add(MessageRow("welcome", "welcome", "С чего начнём?"))
        rows.add(MessageRow("welcome-hint", "hint", "Задайте вопрос, прикрепите файл или выберите подсказку ниже."))
        rows.add(MessageRow("welcome-starters", "starters", ""))
        adapter?.notifyDataSetChanged(); updateSend()
    }
    internal fun selectConversation(id: String, name: String) {
        drawerLayout.closeDrawer(androidx.core.view.GravityCompat.START,ValueAnimator.areAnimatorsEnabled())
        saveDraft(); historyVersion++; cid = id; title = name; busy = false; sending = false
        pending = null; liveId = null; liveText.clear();searchSources=JSONArray();editingResult=null; followTail = true; hideKeyboard(); showChat()
    }
    internal fun showConversations(animate: Boolean = true) {
        saveDraft();hideKeyboard();fillConversationDrawer()
        drawerLayout.openDrawer(androidx.core.view.GravityCompat.START,animate && ValueAnimator.areAnimatorsEnabled())
    }
    internal fun confirmLogout() {
        MaterialAlertDialogBuilder(this).setTitle("Выйти из аккаунта?").setMessage("История останется в вашем аккаунте.")
            .setNegativeButton("Отмена", null).setPositiveButton("Выйти") { _, _ ->
                disconnect();JobNotifications.stop(this);ResultStore.workers.execute{ResultStore.clear(applicationContext)}; api.logout(); drafts.edit().clear().apply(); cid = ""; pending = null; rows.clear();editingResult=null; showLogin()
            }.show()
    }
    private fun openPrivacy() {
        runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://bit-think.space/privacy"))) }.onFailure { notice("Не удалось открыть браузер") }
    }
    internal fun hideKeyboard() {
        (getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager).hideSoftInputFromWindow(host.windowToken, 0)
        composer?.clearFocus()
    }
    private fun saveDraft() { if (page == "chat") composer?.let { drafts.edit().putString(cid, it.text.toString()).apply() } }
    private fun updateScrollButton(show: Boolean) {
        val target = (scrollToBottomBtn?.parent as? View) ?: scrollToBottomBtn ?: return
        val currentlyVisible = target.visibility == View.VISIBLE && target.alpha > 0.5f
        if (show == currentlyVisible) return
        target.animate().cancel()
        if (!MotionEngine.animationsEnabled()) {
            target.visibility = if (show) View.VISIBLE else View.GONE
            target.alpha = if (show) 1f else 0f
            target.translationY = 0f
            return
        }
        if (show) {
            target.visibility = View.VISIBLE
            target.alpha = 0f
            target.translationY = dp(8).toFloat()
            target.animate().alpha(1f).translationY(0f).setDuration(170L).setInterpolator(MotionEngine.EASE_OUT).withLayer().start()
        } else {
            target.animate().alpha(0f).translationY(dp(6).toFloat()).setDuration(140L).withLayer().withEndAction {
                target.visibility = View.GONE
            }.start()
        }
    }
    internal fun updateSend() {
        val busyNow = busy
        send?.apply {
            val enabledNow = ready && !sending && !historyLoading && !uploadBusy && (busyNow || !composer?.text.isNullOrBlank())
            isEnabled = enabledNow
            icon = ContextCompat.getDrawable(this@MainActivity, if (busyNow) R.drawable.ic_stop else R.drawable.ic_send)
            contentDescription = if (busyNow) "Остановить ответ" else "Отправить сообщение"
            MotionEngine.animateSendState(this, enabledNow)
            if (busyNow != lastBusyIcon) {
                lastBusyIcon = busyNow
                MotionEngine.popIcon(this)
            }
        }
        progress?.visibility = if (busyNow || sending) View.VISIBLE else View.INVISIBLE
    }
    private fun setStatus(value: String) {
        val quiet = value == "На связи" || value.isBlank()
        status?.visibility = if (quiet || busy || sending) View.GONE else View.VISIBLE
        status?.text = if (quiet) "" else value
        if ((busy || sending) && liveId != null) {
            if (value !in listOf("Печатает…", "На связи") && value.isNotBlank() && liveSteps.lastOrNull() != value) {
                liveSteps.add(value)
                if (liveSteps.size > 32) liveSteps.removeAt(0)
            }
            val snap = ActivityStatus.parse(liveSteps)
            val index = rows.indexOfFirst { it.id == liveId }
            if (index < 0 && liveText.isEmpty()) {
                rows.add(MessageRow(liveId!!, "status", value, activitySteps = snap.steps, activityDomains = snap.domains))
                adapter?.notifyItemInserted(rows.lastIndex); scrollToEnd()
            } else if (index >= 0 && rows[index].role == "status") {
                rows[index].text = value
                rows[index].activitySteps = snap.steps
                rows[index].activityDomains = snap.domains
                adapter?.notifyItemChanged(index, "state")
            }
        }
        updateSend()
    }
    private fun scrollToEnd() { if (followTail && rows.isNotEmpty()) list?.post { if (followTail && rows.isNotEmpty()) list?.scrollToPosition(rows.lastIndex) } }
    internal fun loadHistory() {
        if (cid.isEmpty()) return
        historyLoading = true; updateSend()
        val requested = cid; val version = ++historyVersion
        background {
          try {
            val json = JSONArray(api.api("/conversations/$requested/messages"))
            val history = (0 until json.length()).map { i ->
                val m = json.getJSONObject(i); val raw = m.optString("content")
                val attachment=m.optJSONObject("attachment")
                val refs=ResultStore.extract(raw,attachment,requested)
                val text=if(refs.any{it.name==raw.trim()})"" else ResultStore.displayText(raw)
                val isBot = m.optString("role") == "assistant"
                val parsedBlocks = if (isBot && text.isNotBlank()) AnswerBlockParser.parse(text) else emptyList()
                val styled = if (isBot && !AnswerBlockParser.hasRichBlocks(parsedBlocks)) currentMarkwon().toMarkdown(text) else null
                MessageRow(m.optString("id", "$i"), m.optString("role"), text, styled,
                    attachment?.optString("original_url")?.ifBlank{attachment.optString("url")},attachment?.optString("name"),m.optJSONArray("search"),results=refs, blocks=parsedBlocks)
            }
            ui {
                if (page != "chat" || cid != requested || version != historyVersion) return@ui
                rows.clear(); rows.addAll(history)
                if (busy && liveId != null) rows.add(MessageRow(liveId!!, if(liveText.isEmpty())"status" else "assistant",
                    if(liveText.isEmpty())liveSteps.lastOrNull()?:"Готовим ответ…" else liveText.toString(),sources=searchSources))
                historyLoading = false; updateSend(); adapter?.notifyDataSetChanged(); scrollToEnd()
            }
          } catch (e: Exception) {
            ui {
                if (cid == requested && version == historyVersion) {
                    historyLoading = false; setStatus("История не загрузилась · обновить в меню")
                    notice(e.message ?: "Проверьте подключение")
                }
            }
          }
        }
    }
    private fun submit() {
        val text = composer?.text.toString().trim()
        if (text.isEmpty() || !ready || busy || sending || historyLoading || uploadBusy) return
        Haptics.confirm(send)
        if(android.os.Build.VERSION.SDK_INT>=33&&!getSharedPreferences("notifications",0).getBoolean("asked",false)&&!JobNotifications.allowed(this)){
            permissionThenSubmit=true;notificationPermission.launch(android.Manifest.permission.POST_NOTIFICATIONS);return
        }
        sending = true; updateSend(); setStatus("Отправляем…")
        val original = cid; val currentEpoch = epoch
        background {
            try {
                val target = if (original.isEmpty()) JSONObject(api.api("/conversations", JSONObject())).getString("id") else original
                val notificationBaseline=if(JobNotifications.allowed(this))runCatching{JobNotifications.baseline(api,target)}.getOrNull()else null
                ui {
                    if (page != "chat" || cid != original || currentEpoch != epoch || !ready) { sending = false; updateSend(); return@ui }
                    cid = target; backCallback?.isEnabled = false
                    val operation = Pending(UUID.randomUUID().toString(), target, text, model=selectedModel,
                        canvasTarget=editingResult?.source?.takeIf{it.startsWith("/uploads/")||it.startsWith("/conversations/")||it.startsWith("https://bit-think.space/")}.orEmpty(),notificationBaseline=notificationBaseline)
                    pending = operation; drafts.edit().putString(target, text).remove("").apply(); sendPending(operation)
                }
            } catch (e: Exception) { ui { sending = false; setStatus("Сообщение не отправлено"); notice(e.message ?: "Повторите попытку") } }
        }
    }
    private fun sendPending(operation: Pending) {
        if(operation.attempts==0)JobNotifications.prepare(this,operation.cid,operation.notificationBaseline)
        operation.attempts++
        val payload = JSONObject().apply { if (operation.model.isNotEmpty()) put("model",operation.model);if(operation.canvasTarget.isNotBlank())put("canvas_target",operation.canvasTarget) }.put("conversation_id", operation.cid).put("content", operation.text).put("request_id", operation.id)
        if (socket?.send(JSONObject().put("type", "message").put("payload", payload).toString()) != true) {
            JobNotifications.cancel(this,operation.cid);sending = false; setStatus("Нет подключения · текст сохранён"); return
        }
        main.postDelayed({ if (pending?.id == operation.id && sending) { setStatus("Проверяем доставку…"); connect() } }, 15000)
    }
    private fun accepted(operation: Pending) {
        historyVersion++
        pending = null; sending = false; busy = true; followTail = true;editingResult=null
        if (composer?.text.toString().trim() == operation.text) composer?.setText("")
        drafts.edit().remove(operation.cid).apply()
        if (rows.firstOrNull()?.role == "welcome") rows.clear()
        rows.add(MessageRow(operation.id, "user", operation.text)); adapter?.notifyDataSetChanged()
        liveId = "live-${operation.id}"; liveText.clear();liveSteps.clear();searchSources=JSONArray(); setStatus("Готовим ответ…"); scrollToEnd()
    }
    private fun stopAnswer() {
        if (ready && busy) {
            socket?.send(JSONObject().put("type", "stop").put("payload", JSONObject().put("conversation_id", cid)).toString())
            setStatus("Останавливаем…")
        }
    }
    private fun connect() {
        if (!active || api.access.isEmpty()) return
        val connection = ++epoch
        socket?.cancel(); socket = null; ready = false; updateSend()
        background {
            try {
                api.api("/auth/me")
                ui {
                    if (!active || connection != epoch || api.access.isEmpty()) return@ui
                    socket = api.http.newWebSocket(Request.Builder().url(ApiSession.WS_URL).build(), object : WebSocketListener() {
                        override fun onOpen(webSocket: WebSocket, response: Response) {
                            webSocket.send(JSONObject().put("type", "auth").put("payload", JSONObject().put("token", api.access)).toString())
                        }
                        override fun onMessage(webSocket: WebSocket, text: String) {
                            val message = runCatching { JSONObject(text) }.getOrNull() ?: return
                            ui { if (connection == epoch && active) event(message) }
                        }
                        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                            if(response?.code in listOf(401,403,404)) ui {
                                if(connection==epoch){disconnect();setStatus("Соединение отклонено сервером");notice("Сервер отклонил соединение (${response?.code}). Повторите вход или обновите подключение в меню.")}
                            } else lost(connection)
                        }
                        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { lost(connection) }
                    })
                }
            } catch (e: Exception) {
                ui {
                    if (connection == epoch) {
                        if(e is ApiException && e.status in listOf(401,403)) {
                            disconnect();api.logout();showLogin();notice("Сессия истекла. Войдите снова.")
                        } else { setStatus("Нет подключения · повторить в меню"); lost(connection) }
                    }
                }
            }
        }
    }
    private fun lost(connection: Int) {
        ui {
            if (!active || connection != epoch) return@ui
            ready = false; setStatus("Переподключаемся…")
            val delay = minOf(30000L, 1000L shl minOf(retryCount++, 5))
            main.postDelayed({ if (active && connection == epoch) connect() }, delay)
        }
    }
    private fun extractDeepLink(i: Intent?) {
        val data = i?.data ?: return
        if (data.host != "bit-think.space") return
        val path = data.path.orEmpty()
        if (path.startsWith("/join/")) {
            val token = path.removePrefix("/join/").substringBefore('/').trim()
            if (token.isNotBlank()) pendingJoinToken = token
        } else if (path.startsWith("/chat")) {
            data.getQueryParameter("c")?.takeIf { it.matches(Regex("[A-Za-z0-9_-]{1,64}")) }?.let { cid = it }
        }
    }
    private fun startHeartbeat(connection: Int) {
        stopHeartbeat()
        lastPongAt = System.currentTimeMillis()
        pingRunnable = object : Runnable {
            override fun run() {
                if (!active || connection != epoch || !ready) return
                if (System.currentTimeMillis() - lastPongAt > 25_000L) {
                    lost(connection); return
                }
                socket?.send(JSONObject().put("type", "ping").put("payload", JSONObject()).toString())
                main.postDelayed(this, 10_000L)
            }
        }.also { main.postDelayed(it, 10_000L) }
    }
    private fun stopHeartbeat() { pingRunnable?.let { main.removeCallbacks(it) }; pingRunnable = null }
    internal fun disconnect() { stopHeartbeat(); epoch++; ready = false; socket?.cancel(); socket = null; updateSend() }
    private fun event(event: JSONObject) {
        val type = event.optString("type"); val p = event.optJSONObject("payload") ?: JSONObject()
        if (type == "pong") { lastPongAt = System.currentTimeMillis(); return }
        if(type=="accepted")JobNotifications.bind(this,p.optString("conversation_id"),p.optString("generation_id"))
        if (type == "jobs") {
            ready = true; busy = false; retryCount = 0; lastPongAt = System.currentTimeMillis()
            startHeartbeat(epoch)
            val jobs = p.optJSONArray("jobs") ?: JSONArray()
            activeJobCids.clear()
            for (i in 0 until jobs.length()) {
                val job = jobs.getJSONObject(i)
                val jobCid = job.optString("conversation_id")
                val err = if (job.isNull("error")) "" else job.optString("error")
                if (jobCid.isNotBlank() && err.isBlank()) activeJobCids.add(jobCid)
                if (cid.isNotEmpty() && jobCid == cid) {
                    busy = err.isBlank()
                    liveId = "live-$cid"; liveText = StringBuilder(job.optString("text"))
                    liveReasoning = StringBuilder(job.optString("reasoning"))
                    searchSources=job.optJSONArray("search")?:JSONArray(); renderStream()
                    setStatus(job.optString("status_text").ifBlank { "Готовим ответ…" })
                }
            }
            val retry = pending
            if (retry != null) sendPending(retry) else { sending = false; if (!busy) setStatus("На связи") }
            if (cid.isNotEmpty() && page == "chat") loadHistory()
            updateSend(); return
        }
        val eventCid = p.optString("conversation_id").ifBlank { event.optString("conversation_id") }
        if (eventCid.isNotEmpty() && eventCid != cid) return
        when (type) {
            "accepted" -> pending?.takeIf { it.id == p.optString("request_id") }?.let { operation ->
                if (operation.attempts <= 1) accepted(operation)
                else {
                    pending = null; sending = false
                    if (composer?.text.toString().trim() == operation.text) composer?.setText("")
                    drafts.edit().remove(operation.cid).apply()
                    busy = p.optString("status") in setOf("queued", "running", "external")
                    if (!busy) { liveId = null; liveText.clear(); liveReasoning.clear() }
                    setStatus(if (busy) "Готовим ответ…" else "На связи"); loadHistory()
                }
            }
            "thinking" -> { busy = true; setStatus("Готовим ответ…") }
            "status" -> setStatus(p.optString("text"))
            "conversation_sync" -> if (!busy && !sending && cid.isNotEmpty() && page == "chat") loadHistory()
            "reasoning_delta" -> {
                busy = true; if (liveId == null) liveId = "live-$cid"
                liveReasoning.append(p.optString("text"))
                val row = rows.lastOrNull { it.id == liveId }
                if (row != null) { row.reasoning = liveReasoning.toString(); scheduleStream() }
            }
            "meta" -> {
                val replaces = p.optString("replaces")
                if (replaces.isNotBlank()) rows.lastOrNull { it.id == liveId }?.metaText = replaces
            }
            "extras" -> {
                searchSources=p.optJSONArray("search")?:JSONArray()
                val idx = rows.indexOfFirst { it.id == liveId }
                if (idx >= 0) {
                    val r = rows[idx]
                    r.sources = searchSources
                    val reasoning = p.optString("reasoning")
                    if (reasoning.isNotBlank()) { liveReasoning = StringBuilder(reasoning); r.reasoning = reasoning }
                    adapter?.notifyItemChanged(idx, "state")
                }
            }
            "chunk" -> {
                busy = true; if (liveId == null) liveId = "live-$cid"
                liveText.append(p.optString("text")); scheduleStream(); setStatus("Печатает…")
            }
            "done", "stopped" -> {
                busy = false; sending = false; pending = null; activeJobCids.remove(cid)
                renderStream(); finalizeMarkdown()
                val empty=rows.indexOfFirst{it.id==liveId && it.role=="status"}
                if(empty>=0){rows.removeAt(empty);adapter?.notifyItemRemoved(empty)}
                liveId = null; liveText.clear(); liveReasoning.clear()
                setStatus(if (type == "stopped") "Ответ остановлен" else "На связи")
                if (type == "done") Haptics.confirm(host)
                status?.announceForAccessibility(if (type == "stopped") "Ответ остановлен" else "Ответ готов")
            }
            "error" -> {
                if (p.optString("request_id") == pending?.id) { JobNotifications.cancel(this,cid);pending = null; sending = false }
                busy = false; setStatus("Не удалось выполнить запрос"); notice(p.optString("message", "Повторите попытку"))
            }
            "file" -> {
                val conversation=cid;val name=p.optString("filename","Результат");val source=p.optString("url");val encoded=p.optString("data")
                fun append(url:String){
                    if(conversation!=cid)return
                    val result=NativeResult(url,name,conversation)
                    rows.add(MessageRow(UUID.randomUUID().toString(),"file","",fileUrl=url,fileName=name,results=listOf(result)))
                    adapter?.notifyItemInserted(rows.lastIndex);scrollToEnd()
                }
                if(ResultStore.validSource(source))append(source)
                else if(encoded.isNotBlank())background{val local=ResultStore.fromBase64(applicationContext,encoded,name);ui{append(local)}}
                else append("conversation-file:$conversation/$name")
            }
        }
    }
    private fun scheduleStream() {
        if (streamScheduled) return
        streamScheduled = true
        // Coalesce bursty events; do not parse or animate Markdown for each token.
        main.postDelayed({ streamScheduled = false; if (page == "chat") renderStream() }, 80)
    }
    private fun renderStream() {
        val id = liveId ?: return
        if (page != "chat" || liveText.isEmpty()) return
        val existing = rows.indexOfFirst { it.id == id }
        val rText = liveReasoning.toString()
        if (existing >= 0) {
            if(rows[existing].role=="status") rows[existing]=MessageRow(id,"assistant",liveText.toString(),sources=searchSources,reasoning=rText)
            else {rows[existing].text=liveText.toString();rows[existing].reasoning=rText;rows[existing].rendered=null}
            adapter?.notifyItemChanged(existing,"stream")
        }
        else { rows.add(MessageRow(id, "assistant", liveText.toString(),sources=searchSources,reasoning=rText)); adapter?.notifyItemInserted(rows.lastIndex) }
        scrollToEnd()
    }
    private fun finalizeMarkdown() {
        val row = rows.lastOrNull { it.role == "assistant" && it.id==liveId } ?: return
        row.steps=liveSteps.toList()
        val snap = ActivityStatus.parse(liveSteps)
        row.activitySteps = snap.steps
        row.activityDomains = snap.domains
        if (liveReasoning.isNotEmpty() && row.reasoning.isBlank()) row.reasoning = liveReasoning.toString()
        val snapshot = row.text
        render.execute {
            val refs=ResultStore.extract(snapshot,null,cid);val display=ResultStore.displayText(snapshot)
            val parsedBlocks = AnswerBlockParser.parse(display)
            val styled = if (!AnswerBlockParser.hasRichBlocks(parsedBlocks)) currentMarkwon().toMarkdown(display) else null
            ui { val index = rows.indexOfFirst { it === row && it.text == snapshot }; if (index >= 0) { row.text=display;row.results=(row.results+refs).distinctBy{it.source};row.blocks=parsedBlocks;row.rendered = styled; adapter?.notifyItemChanged(index, "final") } }
        }
    }

    private inner class MessageHolder(
        val group: LinearLayout, val author: ShimmerTextView, val text: TextView,
        val activityChevron: android.widget.ImageView, val activityDomains: LinearLayout, val activityTimeline: LinearLayout,
        val actions: MaterialButton, val strip: LinearLayout, val sourcesPill: LinearLayout,
        val spinner: PulseDotView, val welcomeMark: android.widget.ImageView,
        val copy: MaterialButton, val share: MaterialButton, val flag: MaterialButton,
        val results: LinearLayout, val blocksContainer: LinearLayout, val codeActions: LinearLayout,
        val reasoningBox: LinearLayout, val reasoningHeader: LinearLayout,
        val reasoningChevron: android.widget.ImageView, val reasoningBody: TextView,
        val meta: TextView, val startersBox: LinearLayout
    ) : RecyclerView.ViewHolder(group) {
        var role = ""
        var resultKey = ""
        var codeKey = ""
        var blockKey = ""
        var domainsKey = ""
        var sourcesKey = ""
    }
    private inner class MessagesAdapter : RecyclerView.Adapter<MessageHolder>() {
        override fun getItemCount() = rows.size
        override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): MessageHolder {
            val p = activePalette()
            val group = column().apply { setPadding(0, dp(10), 0, dp(14)); layoutParams = RecyclerView.LayoutParams(-1, -2) }
            val welcomeMark = android.widget.ImageView(this@MainActivity).apply {
                setImageResource(R.drawable.ic_brand)
                imageTintList = android.content.res.ColorStateList.valueOf(p.accent)
                setPadding(dp(11), dp(11), dp(11), dp(11))
                background = android.graphics.drawable.GradientDrawable().apply {
                    shape = android.graphics.drawable.GradientDrawable.OVAL
                    setColor(p.accentSoft)
                }
                visibility = View.GONE
            }
            group.addView(welcomeMark, lp(dp(48), dp(48)).apply { gravity = Gravity.CENTER_HORIZONTAL; topMargin = dp(108); bottomMargin = dp(14) })

            val byline = LinearLayout(this@MainActivity).apply {
                gravity = Gravity.CENTER_VERTICAL; isClickable = true; isFocusable = true; minimumHeight = dp(48)
                setPadding(dp(12), dp(8), dp(12), dp(8))
                clipChildren = false; clipToPadding = false
            }
            val spinner = PulseDotView(this@MainActivity, p.accent).apply {
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            }
            val author = ShimmerTextView(this@MainActivity).apply {
                textSize = 13.5f; typeface = Fonts.bodyMedium(this@MainActivity)
                setTextColor(p.secondary); maxLines = 1; ellipsize = android.text.TextUtils.TruncateAt.END
            }
            val activityDomains = LinearLayout(this@MainActivity).apply {
                orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL; visibility = View.GONE
                clipChildren = false; clipToPadding = false
            }
            val activityChevron = android.widget.ImageView(this@MainActivity).apply {
                setImageResource(R.drawable.ic_chevron_down)
                imageTintList = android.content.res.ColorStateList.valueOf(p.muted)
                visibility = View.GONE
            }
            byline.addView(spinner, lp(dp(14), dp(14)).apply { marginEnd = dp(8) })
            byline.addView(author, lp(0, -2).apply { weight = 1f; marginEnd = dp(8) })
            byline.addView(activityDomains, lp(-2, -2).apply { marginEnd = dp(6) })
            byline.addView(activityChevron, lp(dp(18), dp(18)))

            // Expandable web-parity ActivityFeed vertical step timeline
            val activityTimeline = column().apply {
                visibility = View.GONE
                setPadding(dp(12), dp(6), dp(8), dp(8))
            }

            // Claude-style collapsible reasoning card with 2dp left accent rail
            val reasoningBox = column().apply {
                visibility = View.GONE
                background = ThemeEngine.cardDrawable(this@MainActivity, p, 14, elevated = false)
            }
            val reasoningHeader = LinearLayout(this@MainActivity).apply {
                gravity = Gravity.CENTER_VERTICAL; isClickable = true; isFocusable = true; minimumHeight = dp(48)
                setPadding(dp(14), dp(10), dp(14), dp(10))
                val mask = android.graphics.drawable.GradientDrawable().apply {
                    setColor(android.graphics.Color.WHITE); cornerRadius = dp(14).toFloat()
                }
                background = android.graphics.drawable.RippleDrawable(android.content.res.ColorStateList.valueOf(p.ripple), null, mask)
            }
            reasoningHeader.addView(android.widget.ImageView(this@MainActivity).apply {
                setImageResource(R.drawable.ic_spark)
                imageTintList = android.content.res.ColorStateList.valueOf(p.accent)
            }, lp(dp(16), dp(16)).apply { marginEnd = dp(8) })
            val reasoningChevron = android.widget.ImageView(this@MainActivity).apply {
                setImageResource(R.drawable.ic_chevron_down)
                imageTintList = android.content.res.ColorStateList.valueOf(p.secondary)
            }
            reasoningHeader.addView(TextView(this@MainActivity).apply {
                text = "Ход мыслей"; textSize = 13.5f; setTextColor(p.secondary)
                typeface = Fonts.bodyMedium(this@MainActivity)
            }, lp(0, -2).apply { weight = 1f })
            reasoningHeader.addView(reasoningChevron, lp(dp(18), dp(18)))
            val reasoningBodyWrap = LinearLayout(this@MainActivity).apply {
                orientation = LinearLayout.HORIZONTAL; setPadding(dp(14), dp(2), dp(14), dp(12))
            }
            reasoningBodyWrap.addView(View(this@MainActivity).apply {
                background = android.graphics.drawable.GradientDrawable().apply {
                    setColor(androidx.core.graphics.ColorUtils.setAlphaComponent(p.accent, 150))
                    cornerRadius = dp(2).toFloat()
                }
            }, lp(dp(2), -1).apply { marginEnd = dp(10) })
            val reasoningBody = TextView(this@MainActivity).apply {
                textSize = 12.5f; typeface = Fonts.body(this@MainActivity)
                setTextColor(p.muted); setLineSpacing(dp(2).toFloat(), 1.25f)
            }
            reasoningBodyWrap.addView(reasoningBody, lp(0, -2).apply { weight = 1f })
            reasoningBodyWrap.visibility = View.GONE
            reasoningBox.addView(reasoningHeader, lp()); reasoningBox.addView(reasoningBodyWrap, lp())

            group.addView(byline, lp().apply { bottomMargin = dp(4) })
            group.addView(activityTimeline, lp().apply { bottomMargin = dp(6) })
            group.addView(reasoningBox, lp().apply { bottomMargin = dp(8) })
            val text = label("", com.google.android.material.R.style.TextAppearance_Material3_BodyLarge).apply {
                setTextIsSelectable(true); setLineSpacing(dp(4).toFloat(), 1.28f); setLinkTextColor(p.accent); linksClickable = true
            }
            group.addView(text, lp())
            val blocksContainer = column().apply { visibility = View.GONE }
            group.addView(blocksContainer, lp())
            val startersBox = column().apply { visibility = View.GONE }
            group.addView(startersBox, lp().apply { topMargin = dp(16) })
            val codeActions = column().apply { visibility = View.GONE }
            group.addView(codeActions, lp())
            val results = column(); group.addView(results, lp())
            val meta = TextView(this@MainActivity).apply { textSize = 11f; typeface = Fonts.body(this@MainActivity); setTextColor(p.muted); visibility = View.GONE }
            group.addView(meta, lp().apply { topMargin = dp(4) })
            fun action(iconId: Int, description: String) = textButton("") {}.apply {
                icon = ContextCompat.getDrawable(this@MainActivity, iconId); iconPadding = 0; iconGravity = MaterialButton.ICON_GRAVITY_TEXT_START
                minWidth = dp(48); minimumWidth = dp(48); minHeight = dp(48); setPadding(0, 0, 0, 0); iconSize = dp(20)
                insetTop = 0; insetBottom = 0
                iconTint = android.content.res.ColorStateList.valueOf(p.secondary); contentDescription = description
                MotionEngine.attachTactilePress(this, 0.92f)
            }
            val actions = action(R.drawable.ic_reply_more, "Действия с ответом")
            val copy = action(R.drawable.ic_reply_copy, "Скопировать ответ")
            val share = action(R.drawable.ic_reply_share, "Поделиться ответом")
            val flag = action(R.drawable.ic_flag, "Сообщить о проблеме")
            val sourcesPill = LinearLayout(this@MainActivity).apply {
                orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
                minimumHeight = dp(44)
                setPadding(dp(12), dp(8), dp(14), dp(8))
                background = ThemeEngine.pillDrawable(this@MainActivity, p.accentSoft, androidx.core.graphics.ColorUtils.setAlphaComponent(p.accent, 85), 0.75f)
                isClickable = true; isFocusable = true; visibility = View.GONE
                clipChildren = false; clipToPadding = false
                MotionEngine.attachTactilePress(this, 0.95f)
            }
            group.addView(sourcesPill, lp(-2, -2).apply { topMargin = dp(10); bottomMargin = dp(2) })
            val strip = LinearLayout(this@MainActivity).apply { gravity = Gravity.START or Gravity.CENTER_VERTICAL }
            strip.addView(copy, lp(dp(48), dp(48))); strip.addView(share, lp(dp(48), dp(48))); strip.addView(flag, lp(dp(48), dp(48))); strip.addView(actions, lp(dp(48), dp(48)))
            group.addView(strip, lp().apply { topMargin = dp(2) })
            return MessageHolder(group, author, text, activityChevron, activityDomains, activityTimeline, actions, strip, sourcesPill, spinner, welcomeMark, copy, share, flag, results, blocksContainer, codeActions, reasoningBox, reasoningHeader, reasoningChevron, reasoningBody, meta, startersBox)
        }
        private fun bindSourcesPill(holder: MessageHolder, row: MessageRow, p: PaletteColors) {
            val sources = row.sources
            val count = sources?.length() ?: 0
            val domains = SiteFavicons.extractDomainsFromSources(sources)
            val newKey = "$count:${domains.joinToString(",")}:${p.id.id}:${p.isDark}"
            val hasSources = count > 0
            holder.sourcesPill.visibility = if (hasSources) View.VISIBLE else View.GONE
            if (!hasSources) {
                holder.sourcesKey = ""
                return
            }
            holder.sourcesPill.setOnClickListener { Haptics.tap(it); showSources(sources!!) }
            if (holder.sourcesKey == newKey) return
            holder.sourcesKey = newKey
            holder.sourcesPill.removeAllViews()
            if (domains.isNotEmpty()) {
                val stack = SiteFavicons.buildFaviconStack(this@MainActivity, domains, p, sizeDp = 20, maxCount = 3, animatePop = false)
                holder.sourcesPill.addView(stack, lp(-2, -2).apply { marginEnd = dp(8) })
            }
            holder.sourcesPill.addView(TextView(this@MainActivity).apply {
                text = if (count > 0) "Источники · $count" else "Источники"
                textSize = 13f; typeface = Fonts.bodySemiBold(this@MainActivity)
                setTextColor(p.accent); maxLines = 1
            })
            holder.sourcesPill.addView(TextView(this@MainActivity).apply {
                text = "›"; textSize = 16f; typeface = Fonts.bodyMedium(this@MainActivity)
                setTextColor(p.accent); setPadding(dp(6), 0, 0, 0)
            })
        }
        private fun bindActivityHeader(holder: MessageHolder, row: MessageRow, p: PaletteColors) {
            val isLiveStatus = row.role == "status"
            val hasCompletedSteps = row.role == "assistant" && row.activitySteps.size > 1 && row.id != liveId
            val showHeader = isLiveStatus || hasCompletedSteps
            val byline = holder.author.parent as View
            byline.visibility = if (showHeader) View.VISIBLE else View.GONE
            if (!showHeader) {
                holder.activityTimeline.visibility = View.GONE
                return
            }
            val snap = if (isLiveStatus) {
                ActivityStatus.parse(if (liveSteps.isNotEmpty()) liveSteps else listOf(row.text))
            } else {
                ActivitySnapshot("Ход работы (${row.activitySteps.size})", row.activitySteps, row.activityDomains)
            }
            val mergedDomains = (snap.domains +
                SiteFavicons.extractDomainsFromSources(row.sources) +
                if (isLiveStatus) SiteFavicons.extractDomainsFromSources(searchSources) else emptyList()
                ).distinct().takeLast(4)

            holder.author.visibility = View.VISIBLE
            holder.author.text = snap.currentTitle
            holder.spinner.visibility = if (isLiveStatus) View.VISIBLE else View.GONE

            val canExpand = snap.steps.size > 1 || snap.steps.any { !it.detail.isNullOrBlank() } || row.reasoning.isNotBlank() || mergedDomains.isNotEmpty()
            byline.background = if (canExpand) ThemeEngine.rippleCard(this@MainActivity, p, 14, elevated = false) else null

            // Overlapping website favicons matching web ActivityFeed.tsx ActiveSites
            val newDomainsKey = "${mergedDomains.joinToString(",")}:${p.id.id}:${p.isDark}"
            if (mergedDomains.isNotEmpty()) {
                holder.activityDomains.visibility = View.VISIBLE
                if (holder.domainsKey != newDomainsKey) {
                    holder.domainsKey = newDomainsKey
                    holder.activityDomains.removeAllViews()
                    holder.activityDomains.addView(
                        SiteFavicons.buildFaviconStack(
                            this@MainActivity, mergedDomains, p,
                            sizeDp = 22, maxCount = 4, animatePop = isLiveStatus
                        )
                    )
                }
            } else {
                holder.domainsKey = ""
                holder.activityDomains.removeAllViews()
                holder.activityDomains.visibility = View.GONE
            }

            holder.activityChevron.visibility = if (canExpand) View.VISIBLE else View.GONE
            val expanded = canExpand && row.id in expandedActivity
            holder.activityChevron.rotation = if (expanded) 180f else 0f

            fun populateTimeline() {
                holder.activityTimeline.removeAllViews()
                if (!expanded) { holder.activityTimeline.visibility = View.GONE; return }
                holder.activityTimeline.visibility = View.VISIBLE
                val wrap = LinearLayout(this@MainActivity).apply { orientation = LinearLayout.HORIZONTAL }
                wrap.addView(View(this@MainActivity).apply {
                    background = android.graphics.drawable.GradientDrawable().apply {
                        setColor(androidx.core.graphics.ColorUtils.setAlphaComponent(p.accent, 110))
                        cornerRadius = dp(2).toFloat()
                    }
                }, lp(dp(2), -1).apply { marginStart = dp(6); marginEnd = dp(10) })
                val listCol = column()
                snap.steps.forEach { step ->
                    val item = column().apply { setPadding(0, dp(2), 0, dp(6)) }
                    item.addView(TextView(this@MainActivity).apply {
                        text = step.title; textSize = 12.5f; typeface = Fonts.bodyMedium(this@MainActivity); setTextColor(p.secondary)
                    })
                    step.detail?.let { det ->
                        item.addView(TextView(this@MainActivity).apply {
                            text = det; textSize = 11.5f; typeface = Fonts.body(this@MainActivity); setTextColor(p.muted); maxLines = 2
                        })
                    }
                    listCol.addView(item, lp())
                }
                if (mergedDomains.isNotEmpty()) {
                    val hs = android.widget.HorizontalScrollView(this@MainActivity).apply { isHorizontalScrollBarEnabled = false }
                    val chips = LinearLayout(this@MainActivity).apply {
                        orientation = LinearLayout.HORIZONTAL
                        setPadding(0, dp(4), 0, dp(2))
                    }
                    mergedDomains.forEach { host ->
                        val chip = LinearLayout(this@MainActivity).apply {
                            orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
                            setPadding(dp(6), dp(5), dp(10), dp(5))
                            background = ThemeEngine.pillDrawable(this@MainActivity, p.surface, p.stroke, 0.75f)
                        }
                        chip.addView(SiteFavicons.createSiteBadge(this@MainActivity, host, p, sizeDp = 18), lp(dp(18), dp(18)).apply { marginEnd = dp(6) })
                        chip.addView(TextView(this@MainActivity).apply {
                            text = host; textSize = 12f; typeface = Fonts.bodyMedium(this@MainActivity)
                            setTextColor(p.secondary); maxLines = 1
                        })
                        chips.addView(chip, lp(-2, -2).apply { marginEnd = dp(6) })
                    }
                    hs.addView(chips)
                    listCol.addView(hs, lp().apply { topMargin = dp(2) })
                }
                wrap.addView(listCol, lp(0, -2).apply { weight = 1f })
                holder.activityTimeline.addView(wrap, lp())
            }
            populateTimeline()
            byline.setOnClickListener(if (canExpand) View.OnClickListener {
                Haptics.tick(it)
                val nowOpen = if (row.id in expandedActivity) { expandedActivity.remove(row.id); false } else { expandedActivity.add(row.id); true }
                holder.activityChevron.rotateChevron(nowOpen)
                holder.activityTimeline.visibility = if (nowOpen) View.VISIBLE else View.GONE
                if (nowOpen) {
                    bindActivityHeader(holder, row, p)
                    MotionEngine.animateReveal(holder.activityTimeline, durationMs = 160L, offsetDp = 4f)
                }
            } else null)
        }
        override fun onBindViewHolder(holder: MessageHolder, position: Int) {
            val row = rows[position]
            val p = activePalette()
            holder.role = row.role
            holder.welcomeMark.visibility = if (row.role == "welcome") View.VISIBLE else View.GONE
            bindActivityHeader(holder, row, p)
            if (row.role == "starters") {
                holder.text.visibility = View.GONE; holder.blocksContainer.visibility = View.GONE; holder.results.visibility = View.GONE; holder.strip.visibility = View.GONE; holder.sourcesPill.visibility = View.GONE
                holder.reasoningBox.visibility = View.GONE; holder.codeActions.visibility = View.GONE; holder.meta.visibility = View.GONE
                holder.startersBox.visibility = View.VISIBLE
                holder.startersBox.removeAllViews()
                fun starterPill(iconRes: Int, title: String, prompt: String) = LinearLayout(this@MainActivity).apply {
                    orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
                    minimumHeight = dp(48)
                    setPadding(dp(14), dp(11), dp(14), dp(11))
                    background = ThemeEngine.rippleCard(this@MainActivity, p, 16, elevated = false)
                    isClickable = true; isFocusable = true
                    MotionEngine.attachTactilePress(this, 0.96f)
                    addView(android.widget.ImageView(this@MainActivity).apply {
                        setImageResource(iconRes)
                        imageTintList = android.content.res.ColorStateList.valueOf(p.accent)
                    }, lp(dp(17), dp(17)).apply { marginEnd = dp(9) })
                    addView(TextView(this@MainActivity).apply {
                        this.text = title; textSize = 13.5f; setTextColor(p.ink)
                        typeface = Fonts.bodyMedium(this@MainActivity)
                        maxLines = 1; ellipsize = android.text.TextUtils.TruncateAt.END
                    }, lp(0, -2).apply { weight = 1f })
                    setOnClickListener { Haptics.tick(this); composerTextSet(prompt); if (ready) submit() }
                }
                val row1 = LinearLayout(this@MainActivity).apply { orientation = LinearLayout.HORIZONTAL }
                row1.addView(starterPill(R.drawable.ic_spark, STARTER_PROMPTS[0].first, STARTER_PROMPTS[0].second), LinearLayout.LayoutParams(0, -2, 1f).apply { marginEnd = dp(8) })
                row1.addView(starterPill(R.drawable.ic_mode_research, STARTER_PROMPTS[1].first, STARTER_PROMPTS[1].second), LinearLayout.LayoutParams(0, -2, 1f))
                val row2 = LinearLayout(this@MainActivity).apply { orientation = LinearLayout.HORIZONTAL }
                row2.addView(starterPill(R.drawable.ic_code, STARTER_PROMPTS[2].first, STARTER_PROMPTS[2].second), LinearLayout.LayoutParams(0, -2, 1f).apply { marginEnd = dp(8) })
                row2.addView(starterPill(R.drawable.ic_mode_document, STARTER_PROMPTS[3].first, STARTER_PROMPTS[3].second), LinearLayout.LayoutParams(0, -2, 1f))
                holder.startersBox.addView(row1, lp().apply { topMargin = dp(8); bottomMargin = dp(8) })
                holder.startersBox.addView(row2, lp())
                MotionEngine.animateReveal(holder.startersBox, delayMs = 60L, durationMs = 200L, offsetDp = 6f)
                return
            } else {
                holder.startersBox.visibility = View.GONE
            }
            val showReasoning = row.role == "assistant" && row.reasoning.isNotBlank()
            holder.reasoningBox.visibility = if (showReasoning) View.VISIBLE else View.GONE
            if (showReasoning) {
                val expanded = row.id in expandedReasoning
                val bodyWrap = holder.reasoningBody.parent as View
                holder.reasoningBody.text = row.reasoning
                bodyWrap.visibility = if (expanded) View.VISIBLE else View.GONE
                holder.reasoningChevron.rotation = if (expanded) 180f else 0f
                holder.reasoningHeader.setOnClickListener {
                    Haptics.tick(it)
                    val nowExpanded = if (row.id in expandedReasoning) { expandedReasoning.remove(row.id); false } else { expandedReasoning.add(row.id); true }
                    bodyWrap.visibility = if (nowExpanded) View.VISIBLE else View.GONE
                    holder.reasoningChevron.rotateChevron(nowExpanded)
                }
            }
            holder.text.setTextAppearance(if (row.role == "user" || row.role == "welcome") com.google.android.material.R.style.TextAppearance_Material3_TitleLarge else com.google.android.material.R.style.TextAppearance_Material3_BodyLarge)
            holder.text.typeface = if (row.role == "welcome") Fonts.brandMedium(this@MainActivity) else Fonts.body(this@MainActivity)
            holder.text.includeFontPadding = true
            holder.text.textSize = when (row.role) { "welcome" -> 30f; "user" -> 15f; "status" -> 13f; "hint" -> 14f; else -> 16f }
            holder.text.gravity = if (row.role == "welcome" || row.role == "hint") Gravity.CENTER_HORIZONTAL else Gravity.START
            holder.text.letterSpacing = if (row.role == "welcome") -0.03f else 0f
            holder.text.visibility = if (row.role == "status" || row.text.isBlank()) View.GONE else View.VISIBLE
            holder.resultKey = row.results.joinToString("|") { it.source }; bindResultCards(holder.results, row.results)
            val useRichBlocks = row.role == "assistant" && row.id != liveId && AnswerBlockParser.hasRichBlocks(row.blocks)
            if (useRichBlocks) {
                holder.text.visibility = View.GONE
                holder.codeActions.visibility = View.GONE
                val newBlockKey = "${row.id}:${row.text.hashCode()}:${p.id.id}:${p.isDark}"
                if (holder.blockKey != newBlockKey) {
                    holder.blockKey = newBlockKey
                    bindAnswerBlocks(holder.blocksContainer, row.blocks, currentMarkwon())
                } else holder.blocksContainer.visibility = View.VISIBLE
            } else {
                holder.blockKey = ""
                holder.blocksContainer.visibility = View.GONE
                holder.text.visibility = if (row.role == "status" || row.text.isBlank()) View.GONE else View.VISIBLE
                val codeKey = if (row.role == "assistant" && row.id != liveId) row.text else ""
                if (holder.codeKey != codeKey) {
                    holder.codeKey = codeKey
                    if (codeKey.isNotBlank()) bindCodeActionChips(holder.codeActions, codeKey) else { holder.codeActions.removeAllViews(); holder.codeActions.visibility = View.GONE }
                }
            }
            holder.meta.visibility = if (row.metaText.isNotBlank()) View.VISIBLE else View.GONE
            holder.meta.text = row.metaText
            val bubble = row.role == "user"
            val textLayout = holder.text.layoutParams as LinearLayout.LayoutParams
            textLayout.width = if (bubble) ViewGroup.LayoutParams.WRAP_CONTENT else ViewGroup.LayoutParams.MATCH_PARENT
            textLayout.gravity = when { bubble -> Gravity.END; row.role == "welcome" || row.role == "hint" -> Gravity.CENTER_HORIZONTAL; else -> Gravity.START }
            textLayout.topMargin = 0
            holder.text.layoutParams = textLayout
            holder.text.maxWidth = if (bubble) ((minOf(resources.displayMetrics.widthPixels, dp(840)) - dp(40)) * .82f).toInt() else Int.MAX_VALUE
            holder.text.setPadding(if (bubble) dp(15) else 0, if (bubble) dp(10) else 0, if (bubble) dp(15) else 0, if (bubble) dp(10) else 0)
            holder.text.background = if (bubble) ThemeEngine.glassBubble(this@MainActivity, p, 22f) else null
            holder.text.setLineSpacing(dp(if (bubble) 1 else 4).toFloat(), if (bubble) 1.18f else 1.28f)
            holder.text.setTextColor(if (row.role == "status" || row.role == "hint") p.secondary else p.ink)
            holder.text.maxLines = if (row.role == "status") 3 else Int.MAX_VALUE
            if (bubble) holder.text.setOnLongClickListener { Haptics.longPress(it); editUserMessage(row, position); true } else holder.text.setOnLongClickListener(null)
            holder.spinner.visibility = if (row.role == "status") View.VISIBLE else View.GONE
            val latest = rows.lastOrNull { it.role == "assistant" } === row
            val showStrip = (row.role == "file" || (row.role == "assistant" && latest)) && !(row.id == liveId && busy)
            holder.strip.visibility = if (showStrip) View.VISIBLE else View.GONE
            if (showStrip) bindSourcesPill(holder, row, p) else holder.sourcesPill.visibility = View.GONE
            holder.actions.setOnClickListener { Haptics.tap(it); messageActions(row) }
            holder.copy.setOnClickListener {
                (getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager).setPrimaryClip(android.content.ClipData.newPlainText("Bit-Think", row.text))
                Haptics.confirm(it)
                MotionEngine.flashCopyCheck(holder.copy, p.accent, p.secondary)
            }
            holder.share.setOnClickListener { Haptics.tap(it); startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, row.text), "Поделиться ответом")) }
            holder.flag.setOnClickListener { Haptics.tap(it); showFeedbackDialog(row) }
            if (!useRichBlocks) {
                if (row.rendered != null) currentMarkwon().setParsedMarkdown(holder.text, row.rendered!!) else holder.text.text = row.text
            }
            if ((row.id == liveId || row.id == pending?.id) && animatedRowIds.add(row.id)) {
                MotionEngine.animateMessageEntrance(holder.group)
            }
        }
        override fun onBindViewHolder(holder: MessageHolder, position: Int, payloads: MutableList<Any>) {
            if (payloads.isNotEmpty()) {
                val row = rows[position]
                val p = activePalette()
                if (holder.role != row.role) { onBindViewHolder(holder, position); return }
                bindActivityHeader(holder, row, p)
                val resultKey = row.results.joinToString("|") { it.source }
                if (holder.resultKey != resultKey) { holder.resultKey = resultKey; bindResultCards(holder.results, row.results) }
                if (row.role == "assistant" && row.reasoning.isNotBlank()) {
                    holder.reasoningBox.visibility = View.VISIBLE
                    holder.reasoningBody.text = row.reasoning
                }
                val useRichBlocks = row.role == "assistant" && row.id != liveId && AnswerBlockParser.hasRichBlocks(row.blocks)
                if (useRichBlocks) {
                    holder.text.visibility = View.GONE
                    holder.codeActions.visibility = View.GONE
                    val newBlockKey = "${row.id}:${row.text.hashCode()}:${p.id.id}:${p.isDark}"
                    if (holder.blockKey != newBlockKey) {
                        holder.blockKey = newBlockKey
                        bindAnswerBlocks(holder.blocksContainer, row.blocks, currentMarkwon())
                    } else holder.blocksContainer.visibility = View.VISIBLE
                } else {
                    holder.blocksContainer.visibility = View.GONE
                    val codeKey = if (row.role == "assistant" && row.id != liveId) row.text else ""
                    if (holder.codeKey != codeKey) {
                        holder.codeKey = codeKey
                        if (codeKey.isNotBlank()) bindCodeActionChips(holder.codeActions, codeKey) else { holder.codeActions.removeAllViews(); holder.codeActions.visibility = View.GONE }
                    }
                    holder.text.visibility = if (row.role == "status" || row.text.isBlank()) View.GONE else View.VISIBLE
                    if (row.rendered != null) currentMarkwon().setParsedMarkdown(holder.text, row.rendered!!) else holder.text.text = row.text
                }
                holder.spinner.visibility = if (row.role == "status") View.VISIBLE else View.GONE
                val latest = rows.lastOrNull { it.role == "assistant" } === row
                val showStrip = (row.role == "file" || (row.role == "assistant" && latest)) && !(row.id == liveId && busy)
                holder.strip.visibility = if (showStrip) View.VISIBLE else View.GONE
                if (showStrip) bindSourcesPill(holder, row, p) else holder.sourcesPill.visibility = View.GONE
            if ((row.id == liveId || row.id == pending?.id) && animatedRowIds.add(row.id)) {
                MotionEngine.animateMessageEntrance(holder.group)
            }
            } else super.onBindViewHolder(holder, position, payloads)
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        editingResult?.let{outState.putString("editingSource",it.source);outState.putString("editingName",it.name)}
        saveCandidate?.let { outState.putString("saveFile",it.absolutePath) }
        saveDraft(); outState.putString("cid", cid); outState.putString("title", title); outState.putString("page", page)
        super.onSaveInstanceState(outState)
    }
    override fun onStart() {
        super.onStart(); active = true
        if (::api.isInitialized && api.access.isNotEmpty()) { if (page == "chat" && cid.isNotEmpty()) loadHistory(); connect() }
    }
    override fun onNewIntent(intent:Intent){
        super.onNewIntent(intent);setIntent(intent)
        intent.getStringExtra("open_conversation")?.takeIf{it.matches(Regex("[A-Za-z0-9_-]{1,64}"))}?.let{target->if(api.access.isNotBlank())selectConversation(target,"Bit-Think")else cid=target}
        extractDeepLink(intent)
        if (api.access.isNotBlank()) pendingJoinToken?.let { t -> pendingJoinToken = null; handleJoinDeepLink(t) }
    }
    override fun onStop() { saveDraft(); active = false; disconnect(); main.removeCallbacksAndMessages(null); streamScheduled = false; super.onStop() }
    override fun onDestroy() { disconnect(); main.removeCallbacksAndMessages(null); io.shutdownNow(); render.shutdownNow(); super.onDestroy() }
}
