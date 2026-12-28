package space.bitsync.android

import android.content.Context
import android.graphics.Typeface
import androidx.core.content.res.ResourcesCompat

/**
 * Bundled website typography: Stolzl (brand/headings) + Inter (body/UI).
 * Safely falls back to system sans-serif in JVM/Robolectric tests where font resources aren't loaded.
 */
object Fonts {
    @Volatile private var stolzlRegular: Typeface? = null
    @Volatile private var stolzlMedium: Typeface? = null
    @Volatile private var stolzlBold: Typeface? = null
    @Volatile private var interRegular: Typeface? = null
    @Volatile private var interMedium: Typeface? = null
    @Volatile private var interSemiBold: Typeface? = null

    private fun load(ctx: Context, resId: Int, fallback: Typeface): Typeface =
        runCatching { ResourcesCompat.getFont(ctx, resId) }.getOrNull() ?: fallback

    fun brand(ctx: Context): Typeface =
        stolzlRegular ?: load(ctx, R.font.stolzl_regular, Typeface.create("sans-serif", Typeface.NORMAL)).also { stolzlRegular = it }

    fun brandMedium(ctx: Context): Typeface =
        stolzlMedium ?: load(ctx, R.font.stolzl_medium, Typeface.create("sans-serif-medium", Typeface.NORMAL)).also { stolzlMedium = it }

    fun brandBold(ctx: Context): Typeface =
        stolzlBold ?: load(ctx, R.font.stolzl_bold, Typeface.create("sans-serif", Typeface.BOLD)).also { stolzlBold = it }

    fun body(ctx: Context): Typeface =
        interRegular ?: load(ctx, R.font.inter_regular, Typeface.create("sans-serif", Typeface.NORMAL)).also { interRegular = it }

    fun bodyMedium(ctx: Context): Typeface =
        interMedium ?: load(ctx, R.font.inter_medium, Typeface.create("sans-serif-medium", Typeface.NORMAL)).also { interMedium = it }

    fun bodySemiBold(ctx: Context): Typeface =
        interSemiBold ?: load(ctx, R.font.inter_semibold, Typeface.create("sans-serif-medium", Typeface.NORMAL)).also { interSemiBold = it }
}
