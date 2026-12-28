package space.bitsync.android

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.media.MediaRecorder
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.OpenableColumns
import android.text.InputType
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.google.android.material.progressindicator.CircularProgressIndicator
import org.json.JSONObject
import java.io.File
import java.util.UUID

internal data class PendingAttachment(
    val id: String = UUID.randomUUID().toString(),
    val name: String,
    var uploading: Boolean = false,
    var done: Boolean = false,
    var error: String? = null
)

internal class VoiceController(private val activity: MainActivity) {
    private var recorder: MediaRecorder? = null
    private var outputFile: File? = null
    private var startedAt = 0L
    private val ticker = Handler(Looper.getMainLooper())
    private var tickRunnable: Runnable? = null
    var recording = false
        private set

    fun toggle(bar: LinearLayout, wave: VoiceWaveView, timer: TextView) {
        if (recording) stopAndTranscribe(bar, wave, timer)
        else start(bar, wave, timer)
    }

    private fun start(bar: LinearLayout, wave: VoiceWaveView, timer: TextView) {
        if (ContextCompat.checkSelfPermission(activity, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            activity.requestMicPermission()
            return
        }
        try {
            val file = File(activity.cacheDir, "voice-${UUID.randomUUID()}.m4a")
            outputFile = file
            val rec = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) MediaRecorder(activity) else @Suppress("DEPRECATION") MediaRecorder()
            rec.setAudioSource(MediaRecorder.AudioSource.MIC)
            rec.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            rec.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            rec.setAudioEncodingBitRate(64000)
            rec.setAudioSamplingRate(16000)
            rec.setOutputFile(file.absolutePath)
            rec.prepare()
            rec.start()
            recorder = rec
            recording = true
            startedAt = System.currentTimeMillis()
            bar.visibility = View.VISIBLE
            MotionEngine.animateReveal(bar, durationMs = 180L, offsetDp = 6f)
            tickRunnable = object : Runnable {
                override fun run() {
                    if (!recording) return
                    val sec = ((System.currentTimeMillis() - startedAt) / 1000L).toInt()
                    timer.text = String.format("%02d:%02d", sec / 60, sec % 60)
                    val amp = runCatching { (recorder?.maxAmplitude ?: 0) / 18000f }.getOrDefault(0.4f)
                    wave.setAmplitude(amp.coerceIn(0.2f, 1f))
                    ticker.postDelayed(this, 180L)
                }
            }.also { ticker.post(it) }
        } catch (e: Exception) {
            cancel(bar)
            activity.notice("Не удалось начать запись: ${e.message ?: "проверьте микрофон"}")
        }
    }

    fun cancel(bar: LinearLayout) {
        recording = false
        tickRunnable?.let { ticker.removeCallbacks(it) }; tickRunnable = null
        runCatching { recorder?.stop() }
        runCatching { recorder?.release() }
        recorder = null
        outputFile?.delete(); outputFile = null
        bar.visibility = View.GONE
    }

    private fun stopAndTranscribe(bar: LinearLayout, wave: VoiceWaveView, timer: TextView) {
        val file = outputFile ?: run { cancel(bar); return }
        recording = false
        tickRunnable?.let { ticker.removeCallbacks(it) }; tickRunnable = null
        runCatching { recorder?.stop() }
        runCatching { recorder?.release() }
        recorder = null
        timer.text = "Расшифровка…"
        wave.setAmplitude(0.3f)
        activity.background {
            try {
                val res = JSONObject(activity.api.transcribeAudio(file, file.name, "audio/mp4"))
                val text = res.optString("text").trim()
                activity.ui {
                    bar.visibility = View.GONE
                    if (text.isBlank() || text.startsWith("❌")) {
                        activity.notice("Не удалось распознать речь")
                    } else {
                        activity.appendComposerText(text)
                    }
                }
            } catch (e: Exception) {
                activity.ui {
                    bar.visibility = View.GONE
                    activity.notice(e.message ?: "Ошибка распознавания речи")
                }
            } finally {
                file.delete()
                outputFile = null
            }
        }
    }
}

internal fun MainActivity.showAttachSheet() {
    val p = activePalette()
    val sheet = BottomSheetDialog(this)
    val panel = column().apply { setPadding(dp(16), dp(10), dp(16), dp(22)) }
    val handle = View(this).apply { background = ThemeEngine.pillDrawable(this@showAttachSheet, p.muted); alpha = 0.45f }
    panel.addView(FrameLayout(this).apply { addView(handle, FrameLayout.LayoutParams(dp(36), dp(4), Gravity.CENTER)) }, lp(-1, dp(16)))
    panel.addView(TextView(this).apply {
        text = "Добавить в беседу"
        textSize = 15f
        typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
        setTextColor(p.ink)
        setPadding(dp(8), dp(4), dp(8), dp(10))
    })

    val list = column()
    fun option(iconRes: Int, title: String, subtitle: String, onClick: () -> Unit) {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = dp(60)
            setPadding(dp(12), dp(10), dp(12), dp(10))
            isClickable = true; isFocusable = true
            background = ThemeEngine.rippleCard(this@showAttachSheet, p, 14, elevated = true)
            MotionEngine.attachTactilePress(this, 0.98f)
            setOnClickListener { sheet.dismiss(); onClick() }
        }
        val iconBox = FrameLayout(this).apply { background = ThemeEngine.cardDrawable(this@showAttachSheet, p, 10, elevated = false) }
        iconBox.addView(ImageView(this).apply {
            setImageResource(iconRes)
            imageTintList = android.content.res.ColorStateList.valueOf(p.accent)
        }, FrameLayout.LayoutParams(dp(20), dp(20), Gravity.CENTER))
        row.addView(iconBox, lp(dp(36), dp(36)))
        val copy = column().apply { setPadding(dp(12), 0, 0, 0) }
        copy.addView(TextView(this).apply { text = title; textSize = 15f; setTextColor(p.ink); typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL) })
        copy.addView(TextView(this).apply { text = subtitle; textSize = 12f; setTextColor(p.secondary) })
        row.addView(copy, lp(0, -2).apply { weight = 1f })
        list.addView(row, lp().apply { bottomMargin = dp(8) })
    }

    option(R.drawable.ic_image, "Фото из галереи", "Можно выбрать несколько снимков") { chooseImages() }
    option(R.drawable.ic_camera, "Сделать фото", "Камера для документов и заметок") { launchCamera() }
    option(R.drawable.ic_attach, "Документы и файлы", "PDF, DOCX, XLSX, TXT до 32 МБ") { chooseUploadMulti() }
    option(R.drawable.ic_spark, "Создать изображение", "Генерация картинки по описанию") { showImageGenerateDialog() }

    panel.addView(list, lp())
    sheet.setContentView(panel)
    sheet.setOnShowListener {
        sheet.findViewById<FrameLayout>(com.google.android.material.R.id.design_bottom_sheet)
            ?.background = ThemeEngine.cardDrawable(this, p, 24, elevated = false)
        LiquidGlass.applyWindowGlassBlur(sheet.window, p, 22)
        MotionEngine.staggerChildren(list, stepMs = 20L)
    }
    sheet.show()
}

internal fun MainActivity.createCameraCaptureUri(): Pair<File, Uri> {
    val dir = File(cacheDir, "camera").apply { mkdirs() }
    val file = File(dir, "photo-${UUID.randomUUID()}.jpg")
    val uri = FileProvider.getUriForFile(this, "$packageName.files", file)
    return file to uri
}

internal fun MainActivity.showImageGenerateDialog() {
    val (box, edit) = field("Опишите изображение", View.generateViewId(), InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE)
    edit.setSingleLine(false); edit.minLines = 3; edit.maxLines = 6
    box.setPadding(dp(20), dp(8), dp(20), 0)
    MaterialAlertDialogBuilder(this)
        .setTitle("Создать изображение")
        .setMessage("Качество можно изменить в выборе режима.")
        .setView(box)
        .setNegativeButton("Отмена", null)
        .setPositiveButton("Создать") { _, _ ->
            val prompt = edit.text.toString().trim()
            if (prompt.isBlank()) { notice("Введите описание изображения"); return@setPositiveButton }
            notice("Создаём изображение…")
            background {
                try {
                    val target = if (cid.isEmpty()) JSONObject(api.api("/conversations", JSONObject())).getString("id") else cid
                    val body = JSONObject().put("prompt", prompt).put("conversation_id", target)
                    val res = JSONObject(api.api("/media/images/generate", body))
                    val url = res.optString("url")
                    ui {
                        cid = target
                        if (url.isNotBlank()) {
                            openResult(NativeResult(url, "Сгенерированное изображение", target))
                            loadHistory()
                        } else {
                            notice("Изображение готово")
                            loadHistory()
                        }
                    }
                } catch (e: Exception) {
                    ui { notice(e.message ?: "Не удалось создать изображение") }
                }
            }
        }
        .show()
}

internal fun MainActivity.renderAttachmentStrip(container: LinearLayout, items: MutableList<PendingAttachment>, onChanged: () -> Unit) {
    container.removeAllViews()
    if (items.isEmpty()) {
        container.visibility = View.GONE
        return
    }
    container.visibility = View.VISIBLE
    val p = activePalette()
    val hs = HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false }
    val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(dp(2), dp(2), dp(2), dp(6)) }
    items.forEach { item ->
        val chip = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = dp(44)
            setPadding(dp(12), dp(4), dp(2), dp(4))
            background = ThemeEngine.cardDrawable(this@renderAttachmentStrip, p, 14, elevated = true)
        }
        if (item.uploading) {
            chip.addView(CircularProgressIndicator(this).apply {
                isIndeterminate = true; indicatorSize = dp(14); trackThickness = dp(2)
                setIndicatorColor(p.accent)
            }, LinearLayout.LayoutParams(dp(16), dp(16)).apply { marginEnd = dp(6) })
        } else {
            chip.addView(ImageView(this).apply {
                setImageResource(if (item.error != null) R.drawable.ic_flag else R.drawable.ic_mode_document)
                imageTintList = android.content.res.ColorStateList.valueOf(if (item.error != null) p.error else p.accent)
            }, LinearLayout.LayoutParams(dp(16), dp(16)).apply { marginEnd = dp(6) })
        }
        chip.addView(TextView(this).apply {
            text = item.name
            textSize = 12f
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.MIDDLE
            maxWidth = dp(150)
            setTextColor(if (item.error != null) p.error else p.ink)
        })
        if (!item.uploading) {
            chip.addView(ImageView(this).apply {
                setImageResource(R.drawable.ic_mode_close)
                imageTintList = android.content.res.ColorStateList.valueOf(p.muted)
                setPadding(dp(10), dp(10), dp(10), dp(10))
                contentDescription = "Убрать ${item.name}"
                isClickable = true; isFocusable = true
                setOnClickListener { Haptics.tick(this); items.removeAll { it.id == item.id }; onChanged() }
            }, LinearLayout.LayoutParams(dp(40), dp(40)))
        }
        row.addView(chip, LinearLayout.LayoutParams(-2, -2).apply { marginEnd = dp(6) })
    }
    hs.addView(row)
    container.addView(hs, lp())
}

internal fun MainActivity.displayNameForUri(uri: Uri): String {
    var name = "document"
    contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
        if (it.moveToFirst()) name = it.getString(0) ?: name
    }
    return name
}
