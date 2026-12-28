package space.bitsync.android

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.graphics.drawable.RippleDrawable
import android.text.TextUtils
import androidx.appcompat.widget.AppCompatTextView
import androidx.core.content.ContextCompat
import com.google.android.material.button.MaterialButton
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.animation.PathInterpolator
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.graphics.ColorUtils
import androidx.dynamicanimation.animation.DynamicAnimation
import androidx.dynamicanimation.animation.SpringAnimation
import androidx.dynamicanimation.animation.SpringForce
import kotlin.math.sin

object MotionEngine {
    val EASE_OUT = PathInterpolator(0.23f, 1f, 0.32f, 1f)
    val EASE_THUMB = PathInterpolator(0.22f, 1f, 0.36f, 1f)
    private val BREATHE = PathInterpolator(0.42f, 0f, 0.58f, 1f)

    fun animationsEnabled(): Boolean = runCatching { ValueAnimator.areAnimatorsEnabled() }.getOrDefault(false)

    private fun findGlassDrawable(view: View): LiquidGlassDrawable? = when (val bg = view.background) {
        is LiquidGlassDrawable -> bg
        is RippleDrawable -> (0 until bg.numberOfLayers).asSequence()
            .map { bg.getDrawable(it) }
            .filterIsInstance<LiquidGlassDrawable>()
            .firstOrNull()
        else -> null
    }

    /**
     * Lazy spring tactile press (zero upfront allocation for long lists).
     * Also nudges the Liquid Glass specular glint toward touch coordinates on tap.
     */
    @SuppressLint("ClickableViewAccessibility")
    fun attachTactilePress(view: View, targetScale: Float = 0.965f) {
        var springX: SpringAnimation? = null
        var springY: SpringAnimation? = null
        fun ensureSprings() {
            if (springX != null) return
            springX = SpringAnimation(view, DynamicAnimation.SCALE_X).apply {
                spring = SpringForce(1f).setStiffness(800f).setDampingRatio(0.85f)
            }
            springY = SpringAnimation(view, DynamicAnimation.SCALE_Y).apply {
                spring = SpringForce(1f).setStiffness(800f).setDampingRatio(0.85f)
            }
        }
        view.setOnTouchListener { v, event ->
            if (animationsEnabled() && v.isEnabled) {
                when (event.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        ensureSprings()
                        springX?.animateToFinalPosition(targetScale)
                        springY?.animateToFinalPosition(targetScale)
                        if (v.width > 0 && v.height > 0) {
                            findGlassDrawable(v)?.setGlint(event.x / v.width, event.y / v.height)
                        }
                    }
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                        springX?.animateToFinalPosition(1f)
                        springY?.animateToFinalPosition(1f)
                        findGlassDrawable(v)?.resetGlint()
                    }
                }
            }
            false
        }
    }

    fun animateReveal(view: View, delayMs: Long = 0L, durationMs: Long = 175L, offsetDp: Float = 7f) {
        view.animate().cancel()
        if (!animationsEnabled()) {
            view.alpha = 1f
            view.translationY = 0f
            return
        }
        val offsetPx = view.resources.displayMetrics.density * offsetDp
        view.alpha = 0f
        view.translationY = offsetPx
        view.animate()
            .alpha(1f)
            .translationY(0f)
            .setStartDelay(delayMs)
            .setDuration(durationMs)
            .setInterpolator(EASE_OUT)
            .withLayer()
            .start()
    }

    fun staggerChildren(parent: ViewGroup, stepMs: Long = 20L, maxItems: Int = 8) {
        if (!animationsEnabled()) return
        val count = minOf(parent.childCount, maxItems)
        for (i in 0 until count) {
            animateReveal(parent.getChildAt(i), delayMs = i * stepMs, durationMs = 170L, offsetDp = 6f)
        }
    }

    fun animateMessageEntrance(view: View) {
        view.animate().cancel()
        if (!animationsEnabled()) {
            view.alpha = 1f
            view.translationY = 0f
            view.scaleX = 1f
            view.scaleY = 1f
            return
        }
        val dy = view.resources.displayMetrics.density * 10f
        view.alpha = 0f
        view.translationY = dy
        view.scaleX = 0.985f
        view.scaleY = 0.985f
        view.animate()
            .alpha(1f)
            .translationY(0f)
            .scaleX(1f)
            .scaleY(1f)
            .setDuration(200L)
            .setInterpolator(EASE_OUT)
            .withLayer()
            .start()
    }

    fun popIcon(view: View) {
        view.animate().cancel()
        if (!animationsEnabled()) {
            view.scaleX = 1f
            view.scaleY = 1f
            return
        }
        view.scaleX = 0.86f
        view.scaleY = 0.86f
        view.animate()
            .scaleX(1f)
            .scaleY(1f)
            .setDuration(150L)
            .setInterpolator(EASE_OUT)
            .withLayer()
            .start()
    }

    fun crossfadePalette(root: View, action: () -> Unit) {
        if (!animationsEnabled() || !root.isLaidOut) {
            action()
            return
        }
        root.animate().cancel()
        root.animate().alpha(0.65f).setDuration(90L).withLayer().withEndAction {
            action()
            root.animate().alpha(1f).setDuration(150L).setInterpolator(EASE_OUT).withLayer().start()
        }.start()
    }

    /** ChatGPT/Claude-style instant copy confirmation: morphs Copy icon -> Checkmark -> Copy. */
    fun flashCopyCheck(button: MaterialButton, accentColor: Int, normalColor: Int) {
        button.icon = ContextCompat.getDrawable(button.context, R.drawable.ic_mode_check)
        button.iconTint = android.content.res.ColorStateList.valueOf(accentColor)
        popIcon(button)
        button.removeCallbacks(button.tag as? Runnable)
        val restore = Runnable {
            button.icon = ContextCompat.getDrawable(button.context, R.drawable.ic_reply_copy)
            button.iconTint = android.content.res.ColorStateList.valueOf(normalColor)
            popIcon(button)
        }
        button.tag = restore
        button.postDelayed(restore, 1400L)
    }

    /** Smoothly animates Send button enabled/disabled emphasis. */
    fun animateSendState(button: View, enabled: Boolean) {
        val targetAlpha = if (enabled) 1f else 0.38f
        if (!animationsEnabled()) {
            button.alpha = targetAlpha
            return
        }
        if (kotlin.math.abs(button.alpha - targetAlpha) < 0.05f) return
        button.animate().cancel()
        if (enabled) {
            button.scaleX = 0.92f; button.scaleY = 0.92f
            button.animate().alpha(targetAlpha).scaleX(1f).scaleY(1f).setDuration(150L).setInterpolator(EASE_OUT).withLayer().start()
        } else {
            button.animate().alpha(targetAlpha).setDuration(120L).withLayer().start()
        }
    }

    fun breatheValue(raw: Float): Float = BREATHE.getInterpolation(raw.coerceIn(0f, 1f))
}

/**
 * Claude/ChatGPT-style shimmering status text ("Готовлю ответ…").
 * Zero per-frame allocations: LinearGradient is built once in onSizeChanged() and shifted via Matrix.
 */
class ShimmerTextView(context: Context) : AppCompatTextView(context) {
    private val shaderMatrix = Matrix()
    private var shimmer: LinearGradient? = null
    private var baseColor = 0
    private var highlightColor = 0
    private var offset = -0.6f
    private var animator: ValueAnimator? = null
    private var hasWindowFocus = true

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        val p = context.activePalette()
        baseColor = p.secondary
        highlightColor = p.ink
        setTextColor(baseColor)
        if (width > 0) buildShader(width.toFloat())
        updateRunning()
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        if (w > 0) buildShader(w.toFloat())
    }

    private fun buildShader(w: Float) {
        if (baseColor == 0) {
            val p = context.activePalette()
            baseColor = p.secondary
            highlightColor = p.ink
        }
        shimmer = LinearGradient(
            0f, 0f, maxOf(40f, w * 0.55f), 0f,
            intArrayOf(baseColor, highlightColor, baseColor),
            floatArrayOf(0f, 0.5f, 1f),
            Shader.TileMode.CLAMP
        )
    }

    override fun onDetachedFromWindow() { stopAnim(); super.onDetachedFromWindow() }
    override fun onVisibilityChanged(changedView: View, visibility: Int) { super.onVisibilityChanged(changedView, visibility); updateRunning() }
    override fun onWindowFocusChanged(hasWindowFocus: Boolean) { super.onWindowFocusChanged(hasWindowFocus); this.hasWindowFocus = hasWindowFocus; updateRunning() }

    private fun updateRunning() {
        if (isAttachedToWindow && isShown && hasWindowFocus && MotionEngine.animationsEnabled()) {
            if (animator == null) {
                animator = ValueAnimator.ofFloat(-0.6f, 1.5f).apply {
                    duration = 1450L
                    repeatCount = ValueAnimator.INFINITE
                    addUpdateListener { offset = it.animatedValue as Float; invalidate() }
                    start()
                }
            }
        } else stopAnim()
    }

    private fun stopAnim() { animator?.cancel(); animator = null }

    override fun onDraw(canvas: Canvas) {
        val s = shimmer
        if (s != null && width > 0 && MotionEngine.animationsEnabled()) {
            shaderMatrix.setTranslate(offset * width, 0f)
            s.setLocalMatrix(shaderMatrix)
            paint.shader = s
        } else {
            paint.shader = null
        }
        super.onDraw(canvas)
    }
}

/** Breathing status dot: caches color on attach, auto-pauses when invisible or unfocused. */
class PulseDotView(context: Context, var dotColor: Int = context.activePalette().accent) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private var phase = 0f
    private var animator: ValueAnimator? = null
    private var hasWindowFocus = true

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        updateRunning()
    }

    override fun onDetachedFromWindow() {
        stopPulse()
        super.onDetachedFromWindow()
    }

    override fun onVisibilityChanged(changedView: View, visibility: Int) {
        super.onVisibilityChanged(changedView, visibility)
        updateRunning()
    }

    override fun onWindowFocusChanged(hasWindowFocus: Boolean) {
        super.onWindowFocusChanged(hasWindowFocus)
        this.hasWindowFocus = hasWindowFocus
        updateRunning()
    }

    private fun updateRunning() {
        if (isAttachedToWindow && isShown && hasWindowFocus && MotionEngine.animationsEnabled()) {
            if (animator == null) {
                animator = ValueAnimator.ofFloat(0f, 1f).apply {
                    duration = 1250L
                    repeatCount = ValueAnimator.INFINITE
                    repeatMode = ValueAnimator.REVERSE
                    addUpdateListener {
                        phase = MotionEngine.breatheValue(it.animatedValue as Float)
                        invalidate()
                    }
                    start()
                }
            }
        } else {
            stopPulse()
            if (!MotionEngine.animationsEnabled()) { phase = 0.5f; invalidate() }
        }
    }

    private fun stopPulse() {
        animator?.cancel()
        animator = null
    }

    override fun onDraw(canvas: Canvas) {
        val cx = width / 2f
        val cy = height / 2f
        val baseR = minOf(width, height) * 0.28f
        paint.color = ColorUtils.setAlphaComponent(dotColor, (52 + 95 * phase).toInt())
        canvas.drawCircle(cx, cy, baseR * (1.1f + 0.55f * phase), paint)
        paint.color = dotColor
        canvas.drawCircle(cx, cy, baseR, paint)
    }
}

/**
 * Zero-allocation shimmer skeleton placeholder:
 * LinearGradient is allocated ONCE in onSizeChanged() and translated via Matrix.setLocalMatrix().
 * Auto-pauses when invisible or unfocused (0% idle CPU/GPU).
 */
class ShimmerBarView(context: Context, private val radiusDp: Float = 8f) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val rect = RectF()
    private val shaderMatrix = Matrix()
    private var shader: LinearGradient? = null
    private var baseColor = 0
    private var highlightColor = 0
    private var radiusPx = radiusDp * context.resources.displayMetrics.density
    private var offset = -1f
    private var animator: ValueAnimator? = null
    private var hasWindowFocus = true

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        val p = context.activePalette()
        baseColor = ColorUtils.setAlphaComponent(p.ink, if (p.isDark) 24 else 18)
        highlightColor = ColorUtils.setAlphaComponent(p.ink, if (p.isDark) 54 else 38)
        radiusPx = radiusDp * resources.displayMetrics.density
        if (width > 0) buildShader(width.toFloat())
        updateRunning()
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        rect.set(0f, 0f, w.toFloat(), h.toFloat())
        if (w > 0) buildShader(w.toFloat())
    }

    private fun buildShader(w: Float) {
        if (baseColor == 0) {
            val p = context.activePalette()
            baseColor = ColorUtils.setAlphaComponent(p.ink, if (p.isDark) 24 else 18)
            highlightColor = ColorUtils.setAlphaComponent(p.ink, if (p.isDark) 54 else 38)
        }
        shader = LinearGradient(0f, 0f, w * 0.6f, 0f, intArrayOf(baseColor, highlightColor, baseColor), floatArrayOf(0f, 0.5f, 1f), Shader.TileMode.CLAMP)
        paint.shader = shader
    }

    override fun onDetachedFromWindow() {
        stopAnim()
        super.onDetachedFromWindow()
    }

    override fun onVisibilityChanged(changedView: View, visibility: Int) {
        super.onVisibilityChanged(changedView, visibility)
        updateRunning()
    }

    override fun onWindowFocusChanged(hasWindowFocus: Boolean) {
        super.onWindowFocusChanged(hasWindowFocus)
        this.hasWindowFocus = hasWindowFocus
        updateRunning()
    }

    private fun updateRunning() {
        if (isAttachedToWindow && isShown && hasWindowFocus && MotionEngine.animationsEnabled()) {
            if (animator == null) {
                animator = ValueAnimator.ofFloat(-0.6f, 1.4f).apply {
                    duration = 1200L
                    repeatCount = ValueAnimator.INFINITE
                    addUpdateListener { offset = it.animatedValue as Float; invalidate() }
                    start()
                }
            }
        } else {
            stopAnim()
        }
    }

    private fun stopAnim() {
        animator?.cancel()
        animator = null
    }

    override fun onDraw(canvas: Canvas) {
        if (rect.isEmpty) return
        val s = shader
        if (s != null && MotionEngine.animationsEnabled()) {
            shaderMatrix.setTranslate(offset * rect.width(), 0f)
            s.setLocalMatrix(shaderMatrix)
            paint.shader = s
        } else {
            paint.shader = null
            paint.color = baseColor
        }
        canvas.drawRoundRect(rect, radiusPx, radiusPx, paint)
    }
}

/** 5-bar animated waveform shown during voice recording. Caches color and auto-pauses offscreen. */
class VoiceWaveView(context: Context) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private var t = 0f
    private var amplitude = 0.5f
    private var animator: ValueAnimator? = null
    private var hasWindowFocus = true

    fun setAmplitude(level: Float) {
        amplitude = level.coerceIn(0.15f, 1f)
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        paint.color = context.activePalette().accent
        updateRunning()
    }

    override fun onDetachedFromWindow() {
        stopAnim()
        super.onDetachedFromWindow()
    }

    override fun onVisibilityChanged(changedView: View, visibility: Int) {
        super.onVisibilityChanged(changedView, visibility)
        updateRunning()
    }

    override fun onWindowFocusChanged(hasWindowFocus: Boolean) {
        super.onWindowFocusChanged(hasWindowFocus)
        this.hasWindowFocus = hasWindowFocus
        updateRunning()
    }

    private fun updateRunning() {
        if (isAttachedToWindow && isShown && hasWindowFocus && MotionEngine.animationsEnabled()) {
            if (animator == null) {
                animator = ValueAnimator.ofFloat(0f, (Math.PI * 2).toFloat()).apply {
                    duration = 900L
                    repeatCount = ValueAnimator.INFINITE
                    addUpdateListener { t = it.animatedValue as Float; invalidate() }
                    start()
                }
            }
        } else stopAnim()
    }

    private fun stopAnim() {
        animator?.cancel()
        animator = null
    }

    override fun onDraw(canvas: Canvas) {
        val bars = 5
        val barW = width / (bars * 2f)
        val gap = barW
        val startX = (width - (bars * barW + (bars - 1) * gap)) / 2f
        val cy = height / 2f
        for (i in 0 until bars) {
            val wave = 0.35f + 0.65f * ((sin(t + i * 0.85f) + 1f) / 2f) * amplitude
            val h = maxOf(barW, height * 0.85f * wave)
            val x = startX + i * (barW + gap)
            canvas.drawRoundRect(x, cy - h / 2f, x + barW, cy + h / 2f, barW / 2f, barW / 2f, paint)
        }
    }
}

/** Interruptible spring-animated pill switch matching web WorkspaceModeSwitch (Чат | Оркестратор). */
class SlidingModeSwitch(
    context: Context,
    private val leftLabel: String = "Чат",
    private val rightLabel: String = "Оркестратор",
    initialRight: Boolean = false,
    private val onToggle: (isRight: Boolean) -> Unit
) : FrameLayout(context) {
    private val density = context.resources.displayMetrics.density
    private val thumb = View(context)
    private val leftText = TextView(context)
    private val rightText = TextView(context)
    private val thumbSpring = SpringAnimation(thumb, DynamicAnimation.TRANSLATION_X).apply {
        spring = SpringForce(0f).setStiffness(480f).setDampingRatio(0.78f)
    }
    var isRight: Boolean = initialRight
        private set

    init {
        val p = context.activePalette()
        val pad = (3 * density).toInt()
        setPadding(pad, pad, pad, pad)
        background = ThemeEngine.glassPill(context, p, 999f)
        thumb.background = ThemeEngine.glassThumb(context, p)
        LiquidGlass.applyGlassShadow(this, p, 6f)
        LiquidGlass.applyGlassShadow(thumb, p, 3f)
        addView(thumb, LayoutParams(0, LayoutParams.MATCH_PARENT))

        val row = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        fun style(tv: TextView, label: String, active: Boolean) = tv.apply {
            text = label
            textSize = 13f
            typeface = Fonts.bodySemiBold(context)
            gravity = Gravity.CENTER
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            setPadding((4 * density).toInt(), 0, (4 * density).toInt(), 0)
            setTextColor(if (active) p.ink else p.muted)
            if (p.isGlass) setShadowLayer(2f * density, 0f, 0.5f * density, if (p.isDark) 0x99000000.toInt() else 0x80FFFFFF.toInt())
            isClickable = true
            isFocusable = true
        }
        row.addView(style(leftText, leftLabel, !isRight), LinearLayout.LayoutParams(0, LayoutParams.MATCH_PARENT, 0.76f))
        row.addView(style(rightText, rightLabel, isRight), LinearLayout.LayoutParams(0, LayoutParams.MATCH_PARENT, 1.24f))
        addView(row, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))

        leftText.setOnClickListener { Haptics.tick(this); setSelected(false, notify = true) }
        rightText.setOnClickListener { Haptics.tick(this); setSelected(true, notify = true) }
        contentDescription = if (isRight) rightLabel else leftLabel
    }

    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        super.onLayout(changed, left, top, right, bottom)
        val innerW = width - paddingLeft - paddingRight
        val leftW = (innerW * 0.38f).toInt()
        val rightW = innerW - leftW
        val targetW = if (isRight) rightW else leftW
        if (thumb.layoutParams.width != targetW) {
            thumb.layoutParams = (thumb.layoutParams as LayoutParams).apply { width = targetW }
            thumb.layout(paddingLeft, paddingTop, paddingLeft + targetW, height - paddingBottom)
        }
        if (!thumbSpring.isRunning) {
            thumb.translationX = if (isRight) leftW.toFloat() else 0f
        }
    }

    fun setSelected(right: Boolean, notify: Boolean = false, animate: Boolean = true) {
        if (isRight == right && notify) return
        isRight = right
        val p = context.activePalette()
        leftText.setTextColor(if (!right) p.ink else p.muted)
        rightText.setTextColor(if (right) p.ink else p.muted)
        contentDescription = if (right) rightLabel else leftLabel
        val innerW = width - paddingLeft - paddingRight
        val leftW = (innerW * 0.38f).toInt()
        val rightW = innerW - leftW
        val targetW = if (right) rightW else leftW
        if (innerW > 0 && thumb.layoutParams.width != targetW) {
            thumb.layoutParams = (thumb.layoutParams as LayoutParams).apply { width = targetW }
        }
        val targetX = if (right) leftW.toFloat() else 0f
        if (animate && MotionEngine.animationsEnabled() && isLaidOut) {
            thumbSpring.animateToFinalPosition(targetX)
        } else {
            thumbSpring.cancel()
            thumb.translationX = targetX
        }
        if (notify) onToggle(right)
    }

    fun refreshPalette() {
        val p = context.activePalette()
        background = ThemeEngine.glassPill(context, p, 999f)
        thumb.background = ThemeEngine.glassThumb(context, p)
        LiquidGlass.applyGlassShadow(this, p, 6f)
        LiquidGlass.applyGlassShadow(thumb, p, 3f)
        leftText.setTextColor(if (!isRight) p.ink else p.muted)
        rightText.setTextColor(if (isRight) p.ink else p.muted)
        val halo = if (p.isDark) 0x99000000.toInt() else 0x80FFFFFF.toInt()
        if (p.isGlass) {
            leftText.setShadowLayer(2f * density, 0f, 0.5f * density, halo)
            rightText.setShadowLayer(2f * density, 0f, 0.5f * density, halo)
        } else {
            leftText.setShadowLayer(0f, 0f, 0f, 0)
            rightText.setShadowLayer(0f, 0f, 0f, 0)
        }
    }
}

/** Smooth hardware-accelerated chevron rotation. */
fun View.rotateChevron(expanded: Boolean) {
    val target = if (expanded) 180f else 0f
    animate().cancel()
    if (MotionEngine.animationsEnabled()) {
        animate().rotation(target).setDuration(180L).setInterpolator(MotionEngine.EASE_OUT).withLayer().start()
    } else rotation = target
}
