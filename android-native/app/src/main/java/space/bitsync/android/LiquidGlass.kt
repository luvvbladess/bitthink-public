package space.bitsync.android

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.LinearGradient
import android.graphics.Outline
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.RadialGradient
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.RenderEffect
import android.graphics.RenderNode
import android.graphics.RuntimeShader
import android.graphics.Shader
import android.graphics.drawable.Drawable
import android.os.Build
import android.view.View
import android.view.ViewOutlineProvider
import android.view.Window
import android.view.WindowManager
import android.widget.FrameLayout
import androidx.annotation.RequiresApi
import androidx.recyclerview.widget.RecyclerView

/**
 * Tahoe / OriginOS 6 silk wallpaper matching frontend/src/theme/liquidGlass.css.
 * Renders ONCE into a 1/4-resolution cached Bitmap and upscales via GPU bilinear filtering:
 * 0% idle CPU/GPU cost, 0 per-frame allocations, 16x lower memory/fill-rate than full-res.
 */
class LiquidWallpaperDrawable(private val isDark: Boolean) : Drawable() {
    private var cached: Bitmap? = null
    private var cachedW = 0
    private var cachedH = 0
    private val bmpPaint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.DITHER_FLAG)
    private val dst = Rect()

    override fun onBoundsChange(bounds: Rect) {
        super.onBoundsChange(bounds)
        val w = bounds.width()
        val h = bounds.height()
        if (w <= 0 || h <= 0) return
        val bw = (w / 4).coerceIn(64, 480)
        val bh = (h / 4).coerceIn(64, 480)
        if (cached != null && bw == cachedW && bh == cachedH) return
        cached?.recycle()
        cachedW = bw
        cachedH = bh
        val bmp = Bitmap.createBitmap(bw, bh, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        val p = Paint(Paint.ANTI_ALIAS_FLAG or Paint.DITHER_FLAG)

        p.shader = LinearGradient(
            0f, 0f, bw * 0.65f, bh.toFloat(),
            if (isDark) intArrayOf(0xFF0C2047.toInt(), 0xFF071124.toInt(), 0xFF040914.toInt())
            else intArrayOf(0xFFCDE4FF.toInt(), 0xFFE6F1FE.toInt(), 0xFFEDE6FF.toInt()),
            floatArrayOf(0f, 0.48f, 1f),
            Shader.TileMode.CLAMP
        )
        c.drawRect(0f, 0f, bw.toFloat(), bh.toFloat(), p)

        // Rich atmospheric orbs so real Liquid Glass blur & refraction read visibly
        drawGlow(
            c, p, bw * 0.14f, bh * 0.10f, maxOf(bw, bh) * 0.60f,
            if (isDark) intArrayOf(0x781EA8FF, 0x260E74B8, 0x00000000)
            else intArrayOf(0x7522B2FF, 0x2038BDF8, 0x00000000)
        )
        drawGlow(
            c, p, bw * 0.88f, bh * 0.34f, maxOf(bw, bh) * 0.56f,
            if (isDark) intArrayOf(0x667C5CFF, 0x244F46E5, 0x00000000)
            else intArrayOf(0x528B6CFF, 0x186366F1, 0x00000000)
        )
        drawGlow(
            c, p, bw * 0.44f, bh * 0.88f, maxOf(bw, bh) * 0.64f,
            if (isDark) intArrayOf(0x5E14B8A6, 0x1F0EA5E9, 0x00000000)
            else intArrayOf(0x5914C2B0, 0x1838BDF8, 0x00000000)
        )
        drawGlow(
            c, p, bw * 0.50f, bh * 0.46f, maxOf(bw, bh) * 0.55f,
            if (isDark) intArrayOf(0x2238BDF8, 0x0838BDF8, 0x00000000)
            else intArrayOf(0xB8FFFFFF.toInt(), 0x3DFFFFFF, 0x00FFFFFF)
        )
        cached = bmp
    }

    private fun drawGlow(c: Canvas, p: Paint, cx: Float, cy: Float, radius: Float, colors: IntArray) {
        p.shader = RadialGradient(cx, cy, maxOf(1f, radius), colors, floatArrayOf(0f, 0.54f, 1f), Shader.TileMode.CLAMP)
        c.drawCircle(cx, cy, radius, p)
    }

    override fun draw(canvas: Canvas) {
        val bmp = cached ?: return
        dst.set(bounds)
        canvas.drawBitmap(bmp, null, dst, bmpPaint)
    }

    override fun setAlpha(alpha: Int) { bmpPaint.alpha = alpha; invalidateSelf() }
    override fun setColorFilter(colorFilter: ColorFilter?) { bmpPaint.colorFilter = colorFilter; invalidateSelf() }
    @Deprecated("Deprecated in Java")
    override fun getOpacity(): Int = PixelFormat.OPAQUE
}

enum class GlassVariant {
    PILL,    // Floating composer & control islands
    CARD,    // Sheets, dialogs, login floating card
    BUBBLE,  // User message crystal bubble (zero blur cost during scroll)
    THUMB,   // Luminous glass droplet for SlidingModeSwitch
    SIDEBAR  // Drawer frosted panel with bright right glass edge
}

/**
 * Directional-lit optical Liquid Glass overlay drawable matching liquidGlass.css.
 * Zero allocations inside draw(): all Paints, RectFs, and Shaders are cached in onBoundsChange().
 */
class LiquidGlassDrawable(
    context: Context,
    private val isDark: Boolean,
    private val variant: GlassVariant = GlassVariant.CARD,
    private val radiusDp: Float = 16f,
    focused: Boolean = false
) : Drawable() {
    private val density = context.resources.displayMetrics.density
    private val rect = RectF()
    private val innerRect = RectF()
    private val bodyPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val glintPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val rimPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private val innerRimPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }

    private var isFocused = focused
    private var glintNx = 0.20f
    private var glintNy = 0.0f
    private var backdropActive = false

    init {
        rimPaint.strokeWidth = maxOf(1f, density * 1.15f)
        innerRimPaint.strokeWidth = maxOf(1f, density * 0.9f)
    }

    /** Slightly lowers body opacity when real GPU backdrop blur is drawn underneath. */
    fun setBackdropActive(active: Boolean) {
        if (backdropActive == active) return
        backdropActive = active
        rebuildShaders()
        invalidateSelf()
    }

    fun setFocused(focused: Boolean) {
        if (isFocused == focused) return
        isFocused = focused
        rebuildShaders()
        invalidateSelf()
    }

    fun setGlint(nx: Float, ny: Float) {
        glintNx = nx.coerceIn(0f, 1f)
        glintNy = ny.coerceIn(0f, 1f)
        rebuildGlintShader()
        invalidateSelf()
    }

    fun resetGlint() {
        glintNx = 0.20f
        glintNy = 0.0f
        rebuildGlintShader()
        invalidateSelf()
    }

    override fun onBoundsChange(bounds: Rect) {
        super.onBoundsChange(bounds)
        if (bounds.isEmpty) return
        val half = rimPaint.strokeWidth / 2f
        rect.set(bounds.left + half, bounds.top + half, bounds.right - half, bounds.bottom - half)
        val inset = rimPaint.strokeWidth + innerRimPaint.strokeWidth / 2f
        innerRect.set(bounds.left + inset, bounds.top + inset, bounds.right - inset, bounds.bottom - inset)
        rebuildShaders()
    }

    private fun rebuildShaders() {
        val w = rect.width()
        val h = rect.height()
        if (w <= 0f || h <= 0f) return

        val bodyColors = when (variant) {
            GlassVariant.PILL -> when {
                // Real transparent crystal glass when live GPU backdrop is drawn beneath
                backdropActive && isDark -> intArrayOf(0x3D0E1D38, 0x22081226, 0x33142B4F)
                backdropActive && !isDark -> intArrayOf(0x2EFFFFFF, 0x12FFFFFF, 0x24DCEFFF)
                isDark -> intArrayOf(0xB010203B.toInt(), 0x990B162B.toInt(), 0xAB142748.toInt())
                else -> intArrayOf(0xB8FFFFFF.toInt(), 0x9EF6FAFF.toInt(), 0xADEBF5FF.toInt())
            }
            GlassVariant.CARD -> when {
                backdropActive && isDark -> intArrayOf(0xB312203A.toInt(), 0xA60A1428.toInt())
                backdropActive && !isDark -> intArrayOf(0xB8FFFFFF.toInt(), 0xA6F2F7FF.toInt())
                isDark -> intArrayOf(0xD112203A.toInt(), 0xC40A1428.toInt())
                else -> intArrayOf(0xD9FFFFFF.toInt(), 0xC7F2F7FF.toInt())
            }
            GlassVariant.BUBBLE -> if (isDark) intArrayOf(0x702B64B8, 0x5217376E)
            else intArrayOf(0x8FFFFFFF.toInt(), 0x6AD4E9FF)
            GlassVariant.THUMB -> if (isDark) intArrayOf(0x736BC2FF, 0x4D2C8EEA)
            else intArrayOf(0xC2FFFFFF.toInt(), 0x99E0EFFF.toInt())
            GlassVariant.SIDEBAR -> if (isDark) intArrayOf(0xD40B162C.toInt(), 0xC7071022.toInt())
            else intArrayOf(0xD9FFFFFF.toInt(), 0xCCEAF4FE.toInt())
        }
        val bodyStops = if (bodyColors.size == 3) floatArrayOf(0f, 0.48f, 1f) else floatArrayOf(0f, 1f)
        bodyPaint.shader = LinearGradient(rect.left, rect.top, rect.left + w * 0.45f, rect.bottom, bodyColors, bodyStops, Shader.TileMode.CLAMP)

        val rimColors = when {
            isFocused -> if (isDark) intArrayOf(0xEB66C2FF.toInt(), 0xB38BD3FF.toInt(), 0xCC54B8FF.toInt())
            else intArrayOf(0xD90A7AFF.toInt(), 0x9958ACFF.toInt(), 0xC20A7AFF.toInt())
            variant == GlassVariant.SIDEBAR -> if (isDark) intArrayOf(0x52FFFFFF, 0x66FFFFFF, 0x4754B8FF)
            else intArrayOf(0xE6FFFFFF.toInt(), 0xFFFFFFFF.toInt(), 0x6E78AFF0)
            isDark -> intArrayOf(0xB8FFFFFF.toInt(), 0x4DAADFFF, 0x6654B8FF)
            else -> intArrayOf(0xFFFFFFFF.toInt(), 0x88FFFFFF.toInt(), 0x6678B4FF)
        }
        rimPaint.shader = LinearGradient(rect.left, rect.top, rect.right, rect.bottom, rimColors, floatArrayOf(0f, 0.45f, 1f), Shader.TileMode.CLAMP)

        val innerColors = if (isDark) intArrayOf(0x4DFFFFFF, 0x00FFFFFF, 0x2654B8FF)
        else intArrayOf(0xD4FFFFFF.toInt(), 0x00FFFFFF, 0x2E78AFF0)
        innerRimPaint.shader = LinearGradient(innerRect.left, innerRect.top, innerRect.left, innerRect.bottom, innerColors, floatArrayOf(0f, 0.42f, 1f), Shader.TileMode.CLAMP)

        rebuildGlintShader()
    }

    private fun rebuildGlintShader() {
        val w = rect.width()
        val h = rect.height()
        if (w <= 0f || h <= 0f) return
        val cx = rect.left + w * glintNx
        val cy = rect.top + h * glintNy
        val r = maxOf(w * 0.72f, 92f * density)
        val glintColor = when (variant) {
            GlassVariant.PILL, GlassVariant.THUMB -> if (isDark) 0x47C3E8FF else 0x9EFFFFFF.toInt()
            GlassVariant.BUBBLE -> if (isDark) 0x339CD6FF else 0x75FFFFFF
            else -> if (isDark) 0x24C3E8FF else 0x59FFFFFF
        }
        glintPaint.shader = RadialGradient(cx, cy, r, intArrayOf(glintColor, 0x00FFFFFF), floatArrayOf(0f, 1f), Shader.TileMode.CLAMP)
    }

    override fun draw(canvas: Canvas) {
        if (rect.isEmpty) return
        val r = if (radiusDp >= 900f) rect.height() / 2f else radiusDp * density
        if (variant == GlassVariant.SIDEBAR) {
            canvas.drawRect(bounds, bodyPaint)
            canvas.drawRect(bounds, glintPaint)
            val edgeX = bounds.right - rimPaint.strokeWidth / 2f
            canvas.drawLine(edgeX, bounds.top.toFloat(), edgeX, bounds.bottom.toFloat(), rimPaint)
            return
        }
        canvas.drawRoundRect(rect, r, r, bodyPaint)
        canvas.drawRoundRect(rect, r, r, glintPaint)
        val ir = (r - rimPaint.strokeWidth).coerceAtLeast(0f)
        canvas.drawRoundRect(innerRect, ir, ir, innerRimPaint)
        canvas.drawRoundRect(rect, r, r, rimPaint)
    }

    override fun setAlpha(alpha: Int) {
        bodyPaint.alpha = alpha; glintPaint.alpha = alpha; rimPaint.alpha = alpha; innerRimPaint.alpha = alpha
        invalidateSelf()
    }

    override fun setColorFilter(colorFilter: ColorFilter?) { bodyPaint.colorFilter = colorFilter; invalidateSelf() }
    @Deprecated("Deprecated in Java")
    override fun getOpacity(): Int = PixelFormat.TRANSLUCENT
}

/**
 * Genuine GPU-accelerated optical Liquid Glass container:
 * - Captures backdropTarget into a 0.35x downscaled RenderNode ONLY when dirty (scroll / layout).
 * - API 33+: Real RenderEffect blur + AGSL RuntimeShader rounded-rect SDF bezel refraction & crystal saturation.
 * - API 31-32: Real RenderEffect blur.
 * - API 26-30 / Robolectric / non-glass palettes: Fast clean translucent LiquidGlassDrawable fallback.
 */
class LiquidGlassView(
    context: Context,
    private val variant: GlassVariant = GlassVariant.PILL,
    private val radiusDp: Float = 26f
) : FrameLayout(context) {
    private val density = context.resources.displayMetrics.density
    private val clipPath = Path()
    private val clipRect = RectF()
    private val locSelf = IntArray(2)
    private val locTarget = IntArray(2)
    private var backdropDirty = true
    private var capturing = false
    private var glassOverlay: LiquidGlassDrawable? = null
    private var activePaletteRef: PaletteColors = context.activePalette()
    private var backdropNode: Any? = null // RenderNode on API 31+
    private var agslShader: Any? = null   // RuntimeShader on API 33+

    var backdropTarget: View? = null
        set(value) {
            field = value
            invalidateBackdrop()
        }

    init {
        setWillNotDraw(false)
        outlineProvider = object : ViewOutlineProvider() {
            override fun getOutline(view: View, outline: Outline) {
                if (view.width <= 0 || view.height <= 0) return
                val r = if (radiusDp >= 900f) view.height / 2f else radiusDp * density
                outline.setRoundRect(0, 0, view.width, view.height, r)
            }
        }
        applyPalette(activePaletteRef)
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        post { invalidateBackdrop() }
    }

    fun applyPalette(palette: PaletteColors) {
        activePaletteRef = palette
        if (palette.isGlass) {
            val d = LiquidGlassDrawable(context, palette.isDark, variant, radiusDp)
            glassOverlay = d
            background = null
            LiquidGlass.applyGlassShadow(this, palette, if (variant == GlassVariant.CARD) 14f else 8f)
        } else {
            glassOverlay = null
            background = if (variant == GlassVariant.PILL) ThemeEngine.glassPill(context, palette, radiusDp)
            else ThemeEngine.cardDrawable(context, palette, radiusDp.toInt(), elevated = false)
            LiquidGlass.applyGlassShadow(this, palette, 0f)
        }
        invalidateBackdrop()
    }

    fun setFocused(focused: Boolean) {
        glassOverlay?.setFocused(focused)
        if (glassOverlay == null) {
            background = ThemeEngine.glassPill(context, activePaletteRef, radiusDp, focused)
        }
        invalidate()
    }

    fun setGlint(nx: Float, ny: Float) { glassOverlay?.setGlint(nx, ny); invalidate() }
    fun resetGlint() { glassOverlay?.resetGlint(); invalidate() }

    fun invalidateBackdrop() {
        backdropDirty = true
        invalidate()
    }

    /** Binds this glass island to a scrollable backdrop with 0% idle GPU/CPU cost. */
    fun bindToBackdrop(target: View, scrollView: RecyclerView? = null) {
        backdropTarget = target
        scrollView?.addOnScrollListener(object : RecyclerView.OnScrollListener() {
            override fun onScrolled(rv: RecyclerView, dx: Int, dy: Int) {
                if (activePaletteRef.isGlass && (dx != 0 || dy != 0)) invalidateBackdrop()
            }
        })
        scrollView?.adapter?.registerAdapterDataObserver(object : RecyclerView.AdapterDataObserver() {
            override fun onChanged() { if (activePaletteRef.isGlass) post { invalidateBackdrop() } }
            override fun onItemRangeInserted(positionStart: Int, itemCount: Int) { if (activePaletteRef.isGlass) post { invalidateBackdrop() } }
            override fun onItemRangeChanged(positionStart: Int, itemCount: Int) { if (activePaletteRef.isGlass) post { invalidateBackdrop() } }
            override fun onItemRangeRemoved(positionStart: Int, itemCount: Int) { if (activePaletteRef.isGlass) post { invalidateBackdrop() } }
        })
        target.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
            if (activePaletteRef.isGlass) invalidateBackdrop()
        }
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        val r = if (radiusDp >= 900f) h / 2f else radiusDp * density
        clipRect.set(0f, 0f, w.toFloat(), h.toFloat())
        clipPath.reset()
        clipPath.addRoundRect(clipRect, r, r, Path.Direction.CW)
        glassOverlay?.setBounds(0, 0, w, h)
        backdropDirty = true
    }

    override fun dispatchDraw(canvas: Canvas) {
        val overlay = glassOverlay
        if (overlay == null) {
            super.dispatchDraw(canvas)
            return
        }
        if (capturing) return

        var drewBackdrop = false
        val target = backdropTarget
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            canvas.isHardwareAccelerated &&
            target != null && target !== this &&
            width > 0 && height > 0 && target.width > 0 && target.height > 0
        ) {
            drewBackdrop = drawHardwareBackdrop(canvas, target)
        }
        overlay.setBackdropActive(drewBackdrop)

        // Draw directional crystal tint, specular rim & glint
        overlay.setBounds(0, 0, width, height)
        overlay.draw(canvas)

        // Draw children cleanly inside rounded clip if needed
        super.dispatchDraw(canvas)
    }

    @RequiresApi(Build.VERSION_CODES.S)
    private fun drawHardwareBackdrop(canvas: Canvas, target: View): Boolean = runCatching {
        val scale = 0.5f
        val nw = (width * scale).toInt().coerceAtLeast(1)
        val nh = (height * scale).toInt().coerceAtLeast(1)
        val node = (backdropNode as? RenderNode) ?: RenderNode("LiquidGlassBackdrop").also { backdropNode = it }

        if (backdropDirty || node.width != nw || node.height != nh || !node.hasDisplayList()) {
            node.setPosition(0, 0, nw, nh)
            getLocationInWindow(locSelf)
            target.getLocationInWindow(locTarget)
            val dx = (locTarget[0] - locSelf[0]).toFloat()
            val dy = (locTarget[1] - locSelf[1]).toFloat()

            capturing = true
            try {
                val rec = node.beginRecording(nw, nh)
                rec.scale(scale, scale)
                rec.translate(dx, dy)
                target.draw(rec)
                node.endRecording()
            } finally {
                capturing = false
            }

            // Light crisp optical blur (3.2f at 0.5x ≈ 6.4px full-res) so background shapes stay visibly refracted!
            val blurRadius = if (activePaletteRef.isDark) 3.6f else 3.2f
            val blurEffect = RenderEffect.createBlurEffect(blurRadius, blurRadius, Shader.TileMode.CLAMP)
            node.setRenderEffect(
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    buildAgslRefractionEffect(nw.toFloat(), nh.toFloat(), blurEffect)
                } else blurEffect
            )
            backdropDirty = false
        }

        val save = canvas.save()
        canvas.clipPath(clipPath)
        canvas.scale(1f / scale, 1f / scale)
        canvas.drawRenderNode(node)
        canvas.restoreToCount(save)
        true
    }.getOrDefault(false)

    @RequiresApi(Build.VERSION_CODES.TIRAMISU)
    private fun buildAgslRefractionEffect(w: Float, h: Float, blur: RenderEffect): RenderEffect {
        val shader = (agslShader as? RuntimeShader) ?: RuntimeShader(LIQUID_GLASS_AGSL).also { agslShader = it }
        val scale = 0.5f
        val r = (if (radiusDp >= 900f) h / 2f else (radiusDp * density * scale)).coerceAtMost(minOf(w, h) * 0.49f)
        val bezel = (16f * density * scale).coerceAtLeast(5f).coerceAtMost(minOf(w, h) * 0.44f)
        shader.setFloatUniform("uSize", w, h)
        shader.setFloatUniform("uRadius", r)
        shader.setFloatUniform("uBezel", bezel)
        shader.setFloatUniform("uStrength", 16.0f * density * scale)
        shader.setFloatUniform("uChroma", 2.2f * density * scale)
        shader.setFloatUniform("uSat", if (activePaletteRef.isDark) 1.38f else 1.28f)
        shader.setFloatUniform("uBright", if (activePaletteRef.isDark) 1.12f else 1.04f)
        shader.setFloatUniform("uIsDark", if (activePaletteRef.isDark) 1f else 0f)
        val refract = RenderEffect.createRuntimeShaderEffect(shader, "content")
        return RenderEffect.createChainEffect(refract, blur)
    }

    companion object {
        // Physical iOS 26 / Tahoe optical Liquid Glass AGSL shader:
        // convex SDF lens refraction + RGB chromatic prism dispersion + Fresnel specular bevel.
        private const val LIQUID_GLASS_AGSL = """
            uniform shader content;
            uniform float2 uSize;
            uniform float uRadius;
            uniform float uBezel;
            uniform float uStrength;
            uniform float uChroma;
            uniform float uSat;
            uniform float uBright;
            uniform float uIsDark;

            float sdRoundRect(float2 p, float2 b, float r) {
                float2 q = abs(p) - b + float2(r);
                return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
            }

            half4 main(float2 coord) {
                float2 halfSize = uSize * 0.5;
                float2 p = coord - halfSize;
                float d = sdRoundRect(p, halfSize, uRadius);
                float2 safeMin = float2(0.5);
                float2 safeMax = uSize - float2(0.5);

                half4 c;
                float specular = 0.0;
                float backGlow = 0.0;

                if (d > -uBezel && d <= 0.5) {
                    float t = clamp(-d / uBezel, 0.0, 1.0);
                    float inv = 1.0 - t;
                    float bend = inv * inv * (1.3 - 0.3 * t);
                    float2 g = float2(
                        sdRoundRect(p + float2(1.0, 0.0), halfSize, uRadius) - sdRoundRect(p - float2(1.0, 0.0), halfSize, uRadius),
                        sdRoundRect(p + float2(0.0, 1.0), halfSize, uRadius) - sdRoundRect(p - float2(0.0, 1.0), halfSize, uRadius)
                    );
                    float2 n = g / max(length(g), 0.001);
                    float2 offset = n * bend * uStrength;
                    float2 prism = n * bend * uChroma;

                    // RGB chromatic prism dispersion along curved glass bevel
                    half rCh = content.eval(clamp(coord - offset + prism, safeMin, safeMax)).r;
                    half4 gSample = content.eval(clamp(coord - offset, safeMin, safeMax));
                    half bCh = content.eval(clamp(coord - offset - prism, safeMin, safeMax)).b;
                    c = half4(rCh, gSample.g, bCh, gSample.a);

                    // Physical Fresnel directional specular bevel
                    float rim = pow(inv, 3.0);
                    float topLeft = max(0.0, dot(n, normalize(float2(-0.6, -0.8))));
                    float bottomRight = max(0.0, dot(n, normalize(float2(0.6, 0.8))));
                    specular = rim * topLeft * (uIsDark > 0.5 ? 0.58 : 0.85);
                    backGlow = rim * bottomRight * (uIsDark > 0.5 ? 0.24 : 0.32);
                } else {
                    // Subtle 1.02x convex lens magnification in clear center
                    float2 centerPos = halfSize + p * 0.98;
                    c = content.eval(clamp(centerPos, safeMin, safeMax));
                }

                float luma = dot(c.rgb, half3(0.2126, 0.7152, 0.0722));
                half3 sat = mix(half3(luma), c.rgb, half(uSat)) * half(uBright);
                half3 rimTint = sat + half3(half(specular)) + half3(0.45, 0.72, 1.0) * half(backGlow);
                return half4(clamp(rimTint, 0.0, 1.0), c.a);
            }
        """
    }
}

object LiquidGlass {
    /** Real hardware blur-behind on dialogs/sheets on Android 12+ (API 31+). */
    fun applyWindowGlassBlur(window: Window?, palette: PaletteColors, radiusDp: Int = 22) {
        if (window == null || !palette.isGlass) return
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
        runCatching {
            val density = window.context.resources.displayMetrics.density
            val px = (radiusDp * density).toInt().coerceIn(8, 80)
            window.addFlags(WindowManager.LayoutParams.FLAG_BLUR_BEHIND)
            window.attributes = window.attributes.apply { blurBehindRadius = px }
            window.setBackgroundBlurRadius(px)
            window.setDimAmount(if (palette.isDark) 0.36f else 0.18f)
        }
    }

    /** Subtle navy-tinted optical shadow for floating glass islands. */
    fun applyGlassShadow(view: View, palette: PaletteColors, elevationDp: Float = 8f) {
        if (!palette.isGlass) {
            view.elevation = 0f
            return
        }
        val density = view.resources.displayMetrics.density
        view.elevation = elevationDp * density
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val spot = if (palette.isDark) 0xB8020612.toInt() else 0x3D0F2A4E
            val ambient = if (palette.isDark) 0x70020612 else 0x220F2A4E
            view.outlineSpotShadowColor = spot
            view.outlineAmbientShadowColor = ambient
        }
    }
}
