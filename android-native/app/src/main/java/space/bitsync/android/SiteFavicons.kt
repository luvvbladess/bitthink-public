package space.bitsync.android

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Outline
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.LruCache
import android.view.Gravity
import android.view.View
import android.view.ViewOutlineProvider
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.math.roundToInt

/**
 * Web-parity overlapping website favicons (matching frontend/src/components/ActivityFeed.tsx SiteBadge/ActiveSites).
 * Fetches icons via an isolated unauthenticated OkHttpClient (never sends Bit-Think Authorization headers or cookies).
 */
internal object SiteFavicons {
    private val URL_REGEX = Regex("https?://([^/\\s:?#)]+)", RegexOption.IGNORE_CASE)
    private val MD_LINK_REGEX = Regex("\\[[^]]+]\\((https?://[^)\\s]+)\\)")
    private val VALID_DOMAIN = Regex("^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$")
    private val PRIVATE_TLD = Regex("\\.(?:internal|local|localhost|lan|home|test|invalid|corp|onion)$")

    private const val FAILED_TTL_MS = 5 * 60 * 1000L
    private const val MAX_CACHE_BYTES = 2 * 1024 * 1024

    private val http: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(4, TimeUnit.SECONDS)
            .readTimeout(4, TimeUnit.SECONDS)
            .callTimeout(4, TimeUnit.SECONDS)
            .followRedirects(true)
            .build()
    }

    private val cache = object : LruCache<String, Bitmap>(MAX_CACHE_BYTES) {
        override fun sizeOf(key: String, value: Bitmap): Int = value.byteCount.coerceAtLeast(1)
    }

    private val failedAt = ConcurrentHashMap<String, Long>()
    private val inFlight = ConcurrentHashMap.newKeySet<String>()
    private val pendingCallbacks = ConcurrentHashMap<String, MutableList<(Bitmap?) -> Unit>>()
    private val mainHandler = Handler(Looper.getMainLooper())

    private val executor = Executors.newFixedThreadPool(2) { r ->
        Thread(r, "site-favicon").apply { isDaemon = true }
    }

    fun normalizePublicDomain(raw: String?): String? {
        if (raw.isNullOrBlank()) return null
        var value = raw.trim().lowercase()
        value = value.removePrefix("https://").removePrefix("http://")
        value = value.substringBefore('/').substringBefore('?').substringBefore('#')
        // Strip optional userinfo and port
        if (value.contains('@')) value = value.substringAfterLast('@')
        value = value.substringBefore(':').trimEnd('.')
        value = value.removePrefix("www.")
        if (value.length !in 3..253) return null
        if (!VALID_DOMAIN.matches(value)) return null
        if (PRIVATE_TLD.containsMatchIn(value)) return null
        return value
    }

    fun faviconUrl(domain: String): String {
        val clean = normalizePublicDomain(domain) ?: domain.trim().lowercase().removePrefix("www.")
        return "https://www.google.com/s2/favicons?domain=${Uri.encode(clean)}&sz=64"
    }

    fun extractDomainsFromText(text: String?): List<String> {
        if (text.isNullOrBlank()) return emptyList()
        val out = LinkedHashSet<String>()
        URL_REGEX.findAll(text).forEach { match ->
            normalizePublicDomain(match.groupValues[1])?.let { out.add(it) }
        }
        return out.toList()
    }

    fun extractDomainsFromSources(sources: JSONArray?): List<String> {
        if (sources == null || sources.length() == 0) return emptyList()
        val out = LinkedHashSet<String>()
        for (i in 0 until sources.length()) {
            val obj = sources.optJSONObject(i) ?: continue
            val url = obj.optString("url")
            if (url.isNotBlank()) {
                normalizePublicDomain(url)?.let { out.add(it) }
            }
            val domain = obj.optString("domain")
            if (domain.isNotBlank()) {
                normalizePublicDomain(domain)?.let { out.add(it) }
            }
            val summary = obj.optString("summary")
            if (summary.isNotBlank()) {
                MD_LINK_REGEX.findAll(summary).forEach { m ->
                    normalizePublicDomain(m.groupValues[1])?.let { out.add(it) }
                }
            }
        }
        return out.toList()
    }

    private fun fetchBitmap(domain: String, callback: (Bitmap?) -> Unit) {
        val cached = cache.get(domain)
        if (cached != null) {
            callback(cached)
            return
        }
        val lastFail = failedAt[domain]
        if (lastFail != null && System.currentTimeMillis() - lastFail < FAILED_TTL_MS) {
            callback(null)
            return
        }
        pendingCallbacks.getOrPut(domain) { mutableListOf() }.add(callback)
        if (!inFlight.add(domain)) return

        executor.execute {
            val bitmap = runCatching {
                val req = Request.Builder()
                    .url(faviconUrl(domain))
                    .header("User-Agent", "BitThink-Android/1.0")
                    .build()
                http.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) return@use null
                    val bytes = resp.body?.bytes() ?: return@use null
                    if (bytes.isEmpty() || bytes.size > 256 * 1024) return@use null
                    val decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return@use null
                    if (decoded.width <= 1 || decoded.height <= 1) {
                        decoded.recycle()
                        null
                    } else decoded
                }
            }.getOrNull()

            if (bitmap != null) {
                cache.put(domain, bitmap)
                failedAt.remove(domain)
            } else {
                failedAt[domain] = System.currentTimeMillis()
            }
            inFlight.remove(domain)
            val callbacks = pendingCallbacks.remove(domain) ?: return@execute
            mainHandler.post { callbacks.forEach { it(bitmap) } }
        }
    }

    fun createSiteBadge(
        context: Context,
        domain: String,
        p: PaletteColors,
        sizeDp: Int = 22
    ): FrameLayout {
        val d = context.resources.displayMetrics.density
        val px = (sizeDp * d).roundToInt().coerceAtLeast(1)
        val ringPx = (1.5f * d).roundToInt().coerceAtLeast(1)
        val insetPx = (2f * d).roundToInt()
        val cleanDomain = normalizePublicDomain(domain) ?: domain.trim().lowercase()
        val letter = cleanDomain.firstOrNull()?.uppercaseChar()?.toString() ?: "?"

        val frame = FrameLayout(context).apply {
            contentDescription = cleanDomain
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(0xFFF8FAFC.toInt())
                setStroke(ringPx, p.bg)
            }
            outlineProvider = object : ViewOutlineProvider() {
                override fun getOutline(view: View, outline: Outline) {
                    outline.setOval(0, 0, view.width, view.height)
                }
            }
            clipToOutline = true
        }

        val monogram = TextView(context).apply {
            text = letter
            textSize = (sizeDp * 0.44f).coerceIn(9f, 13f)
            typeface = Fonts.bodySemiBold(context)
            setTextColor(0xFF334155.toInt())
            gravity = Gravity.CENTER
            includeFontPadding = false
        }
        frame.addView(monogram, FrameLayout.LayoutParams(px, px, Gravity.CENTER))

        val iconView = ImageView(context).apply {
            scaleType = ImageView.ScaleType.FIT_CENTER
            setPadding(insetPx, insetPx, insetPx, insetPx)
            tag = cleanDomain
            visibility = View.INVISIBLE
            outlineProvider = object : ViewOutlineProvider() {
                override fun getOutline(view: View, outline: Outline) {
                    outline.setOval(0, 0, view.width, view.height)
                }
            }
            clipToOutline = true
        }
        frame.addView(iconView, FrameLayout.LayoutParams(px - ringPx * 2, px - ringPx * 2, Gravity.CENTER))

        val cached = cache.get(cleanDomain)
        if (cached != null) {
            iconView.setImageBitmap(cached)
            iconView.alpha = 1f
            iconView.visibility = View.VISIBLE
            monogram.visibility = View.INVISIBLE
        } else {
            fetchBitmap(cleanDomain) { bmp ->
                if (bmp == null) return@fetchBitmap
                if (iconView.tag == cleanDomain && iconView.isAttachedToWindow) {
                    iconView.setImageBitmap(bmp)
                    iconView.visibility = View.VISIBLE
                    if (MotionEngine.animationsEnabled()) {
                        iconView.alpha = 0f
                        iconView.animate().alpha(1f).setDuration(140L).withLayer().start()
                    } else {
                        iconView.alpha = 1f
                    }
                    monogram.visibility = View.INVISIBLE
                }
            }
        }
        return frame
    }

    fun buildFaviconStack(
        context: Context,
        domains: List<String>,
        p: PaletteColors,
        sizeDp: Int = 22,
        maxCount: Int = 4,
        animatePop: Boolean = false
    ): LinearLayout {
        val d = context.resources.displayMetrics.density
        val sizePx = (sizeDp * d).roundToInt().coerceAtLeast(1)
        val overlapPx = (sizeDp * 0.30f * d).roundToInt()
        val stack = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            clipChildren = false
            clipToPadding = false
        }
        val clean = domains.mapNotNull { normalizePublicDomain(it) }.distinct().take(maxCount)
        clean.forEachIndexed { idx, host ->
            val badge = createSiteBadge(context, host, p, sizeDp)
            val lp = LinearLayout.LayoutParams(sizePx, sizePx).apply {
                if (idx > 0) marginStart = -overlapPx
            }
            badge.elevation = (idx + 1) * 0.5f * d
            stack.addView(badge, lp)
            if (animatePop && MotionEngine.animationsEnabled()) {
                badge.scaleX = 0.72f
                badge.scaleY = 0.72f
                badge.alpha = 0f
                badge.animate()
                    .scaleX(1f)
                    .scaleY(1f)
                    .alpha(1f)
                    .setStartDelay(idx * 35L)
                    .setDuration(160L)
                    .setInterpolator(MotionEngine.EASE_OUT)
                    .withLayer()
                    .start()
            }
        }
        return stack
    }
}
