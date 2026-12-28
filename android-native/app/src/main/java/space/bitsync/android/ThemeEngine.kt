package space.bitsync.android

import android.content.Context
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Build
import android.view.View
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.graphics.ColorUtils
import androidx.core.view.WindowInsetsControllerCompat

enum class PaletteId(val id: String, val label: String) {
    CLASSIC("classic", "Классика"),
    IRIS("iris", "Ирис"),
    PINE("pine", "Хвоя"),
    SAND("sand", "Песок"),
    TIDE("tide", "Прилив"),
    BERRY("berry", "Вишня"),
    LIQUID("liquid", "Liquid Glass");

    companion object {
        fun fromId(raw: String?): PaletteId = entries.firstOrNull { it.id == raw } ?: CLASSIC
    }
}

enum class ThemeMode(val id: String, val label: String) {
    SYSTEM("system", "Система"),
    LIGHT("light", "Светлая"),
    DARK("dark", "Тёмная");

    fun nightMode(): Int = when (this) {
        SYSTEM -> AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM
        LIGHT -> AppCompatDelegate.MODE_NIGHT_NO
        DARK -> AppCompatDelegate.MODE_NIGHT_YES
    }

    companion object {
        fun fromId(raw: String?): ThemeMode = entries.firstOrNull { it.id == raw } ?: SYSTEM
    }
}

data class PaletteColors(
    val id: PaletteId,
    val bg: Int,
    val sidebar: Int,
    val paper: Int,
    val surface: Int,
    val elevated: Int,
    val ink: Int,
    val secondary: Int,
    val muted: Int,
    val accent: Int,
    val hover: Int,
    val isDark: Boolean,
    val isGlass: Boolean = id == PaletteId.LIQUID
) {
    val onAccent: Int get() = if (ColorUtils.calculateLuminance(accent) > 0.45) 0xFF0A1418.toInt() else Color.WHITE
    val stroke: Int get() = ColorUtils.setAlphaComponent(if (isGlass) if (isDark) Color.WHITE else accent else ink, if (isGlass) (if (isDark) 42 else 55) else if (isDark) 26 else 22)
    val accentSoft: Int get() = ColorUtils.setAlphaComponent(accent, if (isDark) 42 else 30)
    val ripple: Int get() = ColorUtils.setAlphaComponent(accent, 48)
    val error: Int get() = if (isDark) 0xFFFFB4AB.toInt() else 0xFFBA1A1A.toInt()
    val success: Int get() = if (isDark) 0xFF68D9AC.toInt() else 0xFF0B7A54.toInt()
    val warning: Int get() = if (isDark) 0xFFF4BD76.toInt() else 0xFFB05F10.toInt()
    val scrim: Int get() = if (isDark) 0xAA000000.toInt() else 0x66000000.toInt()
}

object ThemeEngine {
    private const val PREFS = "appearance"
    private const val KEY_PALETTE = "palette_id"
    private const val KEY_MODE = "theme_mode"

    fun paletteId(context: Context): PaletteId =
        PaletteId.fromId(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_PALETTE, null))

    fun setPalette(context: Context, id: PaletteId) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY_PALETTE, id.id).apply()
    }

    fun themeMode(context: Context): ThemeMode =
        ThemeMode.fromId(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_MODE, null))

    fun setThemeMode(context: Context, mode: ThemeMode) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY_MODE, mode.id).apply()
        AppCompatDelegate.setDefaultNightMode(mode.nightMode())
    }

    fun applyStoredMode(context: Context) {
        AppCompatDelegate.setDefaultNightMode(themeMode(context).nightMode())
    }

    fun isDark(context: Context): Boolean = when (themeMode(context)) {
        ThemeMode.DARK -> true
        ThemeMode.LIGHT -> false
        ThemeMode.SYSTEM -> (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    }

    fun colors(id: PaletteId, dark: Boolean): PaletteColors = when (id) {
        PaletteId.CLASSIC -> if (dark) PaletteColors(id, 0xFF0C1012.toInt(), 0xFF10161A.toInt(), 0xFF161C1E.toInt(), 0xFF12181A.toInt(), 0xFF1C2427.toInt(), 0xFFF2F4F5.toInt(), 0xFFC5CBCE.toInt(), 0xFFB0B8BB.toInt(), 0xFF51BDE6.toInt(), 0xFF36A7D2.toInt(), true)
        else PaletteColors(id, 0xFFF3F7F8.toInt(), 0xFFEEF4F5.toInt(), 0xFFFFFFFF.toInt(), 0xFFE7EEF0.toInt(), 0xFFFFFFFF.toInt(), 0xFF122024.toInt(), 0xFF3D5157.toInt(), 0xFF50646A.toInt(), 0xFF076A8A.toInt(), 0xFF075773.toInt(), false)
        PaletteId.IRIS -> if (dark) PaletteColors(id, 0xFF141120.toInt(), 0xFF1B172B.toInt(), 0xFF211D33.toInt(), 0xFF1D192F.toInt(), 0xFF2B2541.toInt(), 0xFFF5F1FF.toInt(), 0xFFD6CDEC.toInt(), 0xFFBDB2D9.toInt(), 0xFFC0A3FF.toInt(), 0xFFAB89F3.toInt(), true)
        else PaletteColors(id, 0xFFF8F6FF.toInt(), 0xFFEEEAFB.toInt(), 0xFFFEFEFF.toInt(), 0xFFEAE5FA.toInt(), 0xFFFFFFFF.toInt(), 0xFF241C3D.toInt(), 0xFF534770.toInt(), 0xFF635581.toInt(), 0xFF6036AD.toInt(), 0xFF502593.toInt(), false)
        PaletteId.PINE -> if (dark) PaletteColors(id, 0xFF0D1916.toInt(), 0xFF11221E.toInt(), 0xFF172B25.toInt(), 0xFF142620.toInt(), 0xFF1E342D.toInt(), 0xFFECFAF1.toInt(), 0xFFBDDDCF.toInt(), 0xFFA6C8BA.toInt(), 0xFF68D9AC.toInt(), 0xFF4AC499.toInt(), true)
        else PaletteColors(id, 0xFFF3F8F3.toInt(), 0xFFE5F1E9.toInt(), 0xFFFDFFFC.toInt(), 0xFFE1EDE5.toInt(), 0xFFFFFFFF.toInt(), 0xFF102C23.toInt(), 0xFF37574B.toInt(), 0xFF496657.toInt(), 0xFF086348.toInt(), 0xFF095339.toInt(), false)
        PaletteId.SAND -> if (dark) PaletteColors(id, 0xFF1B1612.toInt(), 0xFF231D16.toInt(), 0xFF2B231B.toInt(), 0xFF261F18.toInt(), 0xFF362C22.toInt(), 0xFFFFF5E3.toInt(), 0xFFE4D1B6.toInt(), 0xFFCDB89D.toInt(), 0xFFF4BD76.toInt(), 0xFFE4A654.toInt(), true)
        else PaletteColors(id, 0xFFFBF6EB.toInt(), 0xFFF3E9D8.toInt(), 0xFFFFFDF7.toInt(), 0xFFF2E7D4.toInt(), 0xFFFFFEF9.toInt(), 0xFF30251C.toInt(), 0xFF614E38.toInt(), 0xFF705E49.toInt(), 0xFF92431B.toInt(), 0xFF783510.toInt(), false)
        PaletteId.TIDE -> if (dark) PaletteColors(id, 0xFF0A1325.toInt(), 0xFF101D34.toInt(), 0xFF15233C.toInt(), 0xFF122038.toInt(), 0xFF1D3050.toInt(), 0xFFF1F6FF.toInt(), 0xFFC6D9F4.toInt(), 0xFFABBEDA.toInt(), 0xFF8EBAFF.toInt(), 0xFF72A4F6.toInt(), true)
        else PaletteColors(id, 0xFFF3F7FF.toInt(), 0xFFE6EEFA.toInt(), 0xFFFFFFFF.toInt(), 0xFFE2EBFB.toInt(), 0xFFFCFDFF.toInt(), 0xFF132545.toInt(), 0xFF354D71.toInt(), 0xFF485F82.toInt(), 0xFF224FAE.toInt(), 0xFF193F91.toInt(), false)
        PaletteId.BERRY -> if (dark) PaletteColors(id, 0xFF1C1018.toInt(), 0xFF26151F.toInt(), 0xFF2F1D27.toInt(), 0xFF291922.toInt(), 0xFF3B2330.toInt(), 0xFFFFF0F5.toInt(), 0xFFEDCBD8.toInt(), 0xFFD6AEBE.toInt(), 0xFFFF99BB.toInt(), 0xFFED80A6.toInt(), true)
        else PaletteColors(id, 0xFFFFF6F7.toInt(), 0xFFF8E9ED.toInt(), 0xFFFFFDFD.toInt(), 0xFFF8E5EB.toInt(), 0xFFFFFFFF.toInt(), 0xFF371C2A.toInt(), 0xFF674455.toInt(), 0xFF795267.toInt(), 0xFFA02255.toInt(), 0xFF841644.toInt(), false)
        PaletteId.LIQUID -> if (dark) PaletteColors(id, 0xFF070D19.toInt(), 0xFF0B1426.toInt(), 0xFF101D35.toInt(), 0xFF0D182D.toInt(), 0xFF162642.toInt(), 0xFFF2F7FF.toInt(), 0xFFBDD0E8.toInt(), 0xFF8EA8C7.toInt(), 0xFF54B8FF.toInt(), 0xFF2EA3FF.toInt(), true, true)
        else PaletteColors(id, 0xFFE7F0FB.toInt(), 0xFFDDE8F6.toInt(), 0xFFF7FBFF.toInt(), 0xFFDCE7F5.toInt(), 0xFFFFFFFF.toInt(), 0xFF0E1B2A.toInt(), 0xFF354B63.toInt(), 0xFF526A85.toInt(), 0xFF0A7AFF.toInt(), 0xFF0062D6.toInt(), false, true)
    }

    fun bgDrawable(palette: PaletteColors): Drawable {
        return if (palette.isGlass) LiquidWallpaperDrawable(palette.isDark)
        else GradientDrawable().apply { setColor(palette.bg) }
    }

    fun glassPill(context: Context, palette: PaletteColors, radiusDp: Float = 26f, focused: Boolean = false): Drawable {
        return if (palette.isGlass) LiquidGlassDrawable(context, palette.isDark, GlassVariant.PILL, radiusDp, focused)
        else {
            val density = context.resources.displayMetrics.density
            GradientDrawable().apply {
                setColor(palette.surface)
                cornerRadius = radiusDp * density
                if (focused) setStroke(maxOf(1, (1.25f * density).toInt()), palette.accent)
                else setStroke(maxOf(1, (0.75f * density).toInt()), palette.stroke)
            }
        }
    }

    fun glassBubble(context: Context, palette: PaletteColors, radiusDp: Float = 20f): Drawable {
        return if (palette.isGlass) LiquidGlassDrawable(context, palette.isDark, GlassVariant.BUBBLE, radiusDp)
        else cardDrawable(context, palette, radiusDp.toInt(), elevated = false)
    }

    fun glassThumb(context: Context, palette: PaletteColors): Drawable {
        return if (palette.isGlass) LiquidGlassDrawable(context, palette.isDark, GlassVariant.THUMB, 999f)
        else pillDrawable(context, palette.elevated, palette.stroke, 0.75f)
    }

    fun glassSidebar(context: Context, palette: PaletteColors): Drawable {
        return if (palette.isGlass) LiquidGlassDrawable(context, palette.isDark, GlassVariant.SIDEBAR, 0f)
        else GradientDrawable().apply { setColor(palette.sidebar) }
    }

    fun cardDrawable(
        context: Context,
        palette: PaletteColors,
        radiusDp: Int = 14,
        elevated: Boolean = false,
        selected: Boolean = false
    ): Drawable {
        if (palette.isGlass && !selected) {
            val variant = if (elevated) GlassVariant.PILL else GlassVariant.CARD
            return LiquidGlassDrawable(context, palette.isDark, variant, radiusDp.toFloat())
        }
        val density = context.resources.displayMetrics.density
        val base = when {
            selected -> palette.accentSoft
            elevated -> palette.elevated
            else -> palette.paper
        }
        val strokeColor = if (selected) palette.accent else palette.stroke
        val strokeWidth = if (selected) maxOf(1, (density * 1f).toInt()) else 0
        return GradientDrawable().apply {
            setColor(base)
            cornerRadius = radiusDp * density
            if (strokeWidth > 0) setStroke(strokeWidth, strokeColor)
        }
    }

    fun rippleCard(
        context: Context,
        palette: PaletteColors,
        radiusDp: Int = 14,
        elevated: Boolean = false,
        selected: Boolean = false
    ): RippleDrawable {
        val density = context.resources.displayMetrics.density
        val mask = GradientDrawable().apply { setColor(Color.WHITE); cornerRadius = radiusDp * density }
        return RippleDrawable(ColorStateList.valueOf(palette.ripple), cardDrawable(context, palette, radiusDp, elevated, selected), mask)
    }

    fun pillDrawable(context: Context, fill: Int, stroke: Int = Color.TRANSPARENT, strokeDp: Float = 1f): GradientDrawable {
        val density = context.resources.displayMetrics.density
        return GradientDrawable().apply {
            setColor(fill)
            cornerRadius = 999f * density
            if (stroke != Color.TRANSPARENT) setStroke(maxOf(1, (strokeDp * density).toInt()), stroke)
        }
    }

    fun applyLiquidGlass(view: View, palette: PaletteColors, elevationDp: Float = 4f) {
        LiquidGlass.applyGlassShadow(view, palette, elevationDp)
    }

    fun applySystemBars(activity: AppCompatActivity, palette: PaletteColors) {
        val controller = WindowInsetsControllerCompat(activity.window, activity.window.decorView)
        controller.isAppearanceLightStatusBars = !palette.isDark
        controller.isAppearanceLightNavigationBars = !palette.isDark
    }
}

fun Context.activePalette(): PaletteColors = ThemeEngine.colors(ThemeEngine.paletteId(this), ThemeEngine.isDark(this))
fun Context.isDarkTheme(): Boolean = ThemeEngine.isDark(this)
