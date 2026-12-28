package space.bitsync.android

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ThemeEngineTest {
    @Test
    fun allSevenPalettesProvideDistinctLightAndDarkColors() {
        assertEquals(7, PaletteId.entries.size)
        PaletteId.entries.forEach { id ->
            val light = ThemeEngine.colors(id, dark = false)
            val dark = ThemeEngine.colors(id, dark = true)
            assertNotEquals("Light/dark bg should differ for $id", light.bg, dark.bg)
            assertNotEquals("Light/dark ink should differ for $id", light.ink, dark.ink)
            assertEquals(id == PaletteId.LIQUID, light.isGlass)
            assertEquals(id == PaletteId.LIQUID, dark.isGlass)
        }
    }

    @Test
    fun paletteAndThemeModePersist() {
        val ctx = RuntimeEnvironment.getApplication()
        ThemeEngine.setPalette(ctx, PaletteId.IRIS)
        ThemeEngine.setThemeMode(ctx, ThemeMode.DARK)
        assertEquals(PaletteId.IRIS, ThemeEngine.paletteId(ctx))
        assertEquals(ThemeMode.DARK, ThemeEngine.themeMode(ctx))
        assertTrue(ThemeEngine.isDark(ctx))
        ThemeEngine.setPalette(ctx, PaletteId.LIQUID)
        assertEquals(PaletteId.LIQUID, ThemeEngine.paletteId(ctx))
    }

    @Test
    fun codeExtractorAndCanvasWrappersWork() {
        val md = """
            Here is code:
            ```mermaid
            graph TD; A-->B;
            ```
            ```kotlin
            fun hi() = "ok"
            ```
        """.trimIndent()
        val snippets = CodeExtractor.extract(md)
        assertEquals(2, snippets.size)
        assertEquals("mermaid", snippets[0].lang)
        assertEquals("kotlin", snippets[1].lang)
        assertTrue(CanvasDocument.wrapMermaid(snippets[0].code, true).contains("mermaid"))
        assertTrue(CanvasDocument.wrapCode("<script>", false).contains("&lt;script&gt;"))
        assertTrue(CanvasDocument.wrapSvg("<svg></svg>", true).contains("<svg>"))
    }

    @Test
    fun liquidWallpaperAndGlassDrawablesRenderWithoutErrors() {
        val ctx = RuntimeEnvironment.getApplication()
        val bmp = android.graphics.Bitmap.createBitmap(240, 480, android.graphics.Bitmap.Config.ARGB_8888)
        val canvas = android.graphics.Canvas(bmp)

        listOf(false, true).forEach { dark ->
            val wallpaper = LiquidWallpaperDrawable(dark)
            wallpaper.setBounds(0, 0, 240, 480)
            wallpaper.draw(canvas)
            // Resize triggers safe bitmap re-cache
            wallpaper.setBounds(0, 0, 320, 640)
            wallpaper.draw(canvas)

            GlassVariant.entries.forEach { variant ->
                val glass = LiquidGlassDrawable(ctx, dark, variant, radiusDp = 22f)
                glass.setBounds(0, 0, 200, 80)
                glass.draw(canvas)
                glass.setGlint(0.75f, 0.4f)
                glass.draw(canvas)
                glass.setFocused(true)
                glass.draw(canvas)
                glass.resetGlint()
                glass.draw(canvas)
            }
        }
        bmp.recycle()
    }

    @Test
    fun motionViewsDrawSafelyWithoutCrash() {
        val ctx = RuntimeEnvironment.getApplication()
        val bmp = android.graphics.Bitmap.createBitmap(120, 40, android.graphics.Bitmap.Config.ARGB_8888)
        val canvas = android.graphics.Canvas(bmp)

        listOf(ShimmerBarView(ctx), PulseDotView(ctx), VoiceWaveView(ctx)).forEach { v ->
            v.measure(
                android.view.View.MeasureSpec.makeMeasureSpec(120, android.view.View.MeasureSpec.EXACTLY),
                android.view.View.MeasureSpec.makeMeasureSpec(40, android.view.View.MeasureSpec.EXACTLY)
            )
            v.layout(0, 0, 120, 40)
            v.draw(canvas)
        }
        bmp.recycle()
    }

    @Test
    fun fontsAndLiquidGlassViewRenderSafely() {
        val ctx = RuntimeEnvironment.getApplication()
        assertNotEquals(null, Fonts.brand(ctx))
        assertNotEquals(null, Fonts.brandMedium(ctx))
        assertNotEquals(null, Fonts.brandBold(ctx))
        assertNotEquals(null, Fonts.body(ctx))
        assertNotEquals(null, Fonts.bodyMedium(ctx))
        assertNotEquals(null, Fonts.bodySemiBold(ctx))

        ThemeEngine.setPalette(ctx, PaletteId.LIQUID)
        val glassView = LiquidGlassView(ctx, GlassVariant.PILL, radiusDp = 26f)
        val backdrop = android.widget.FrameLayout(ctx)
        backdrop.measure(
            android.view.View.MeasureSpec.makeMeasureSpec(320, android.view.View.MeasureSpec.EXACTLY),
            android.view.View.MeasureSpec.makeMeasureSpec(640, android.view.View.MeasureSpec.EXACTLY)
        )
        backdrop.layout(0, 0, 320, 640)
        glassView.bindToBackdrop(backdrop)
        glassView.measure(
            android.view.View.MeasureSpec.makeMeasureSpec(280, android.view.View.MeasureSpec.EXACTLY),
            android.view.View.MeasureSpec.makeMeasureSpec(60, android.view.View.MeasureSpec.EXACTLY)
        )
        glassView.layout(0, 0, 280, 60)
        val bmp = android.graphics.Bitmap.createBitmap(280, 60, android.graphics.Bitmap.Config.ARGB_8888)
        glassView.draw(android.graphics.Canvas(bmp))
        glassView.setFocused(true)
        glassView.invalidateBackdrop()
        glassView.draw(android.graphics.Canvas(bmp))
        bmp.recycle()
    }

    @Test
    fun activityStatusParsesWebTagsAndHidesInternalNoise() {
        val noise = ActivityStatus.parse(listOf("Вызов внутреннего инструмента: служебные подробности"))
        assertEquals("Готовлю ответ…", noise.currentTitle)
        assertTrue(noise.steps.isEmpty())

        val rich = ActivityStatus.parse(
            listOf(
                "[search] живой поиск смартфонов 2026",
                "[browse] gsmarena.com",
                "python_run"
            )
        )
        assertEquals(3, rich.steps.size)
        assertEquals("Поиск в интернете", rich.steps[0].title)
        assertEquals("gsmarena.com", rich.domains.first())
        assertEquals("Обрабатываю данные для задачи", rich.currentTitle)
    }

    @Test
    fun answerBlockParserSplitsProseTableAndCode() {
        val md = """
            Intro paragraph

            | Модель | Балл |
            | --- | --- |
            | A | 95 |
            | B | 88 |

            ```kotlin
            println("hi")
            ```

            Outro
        """.trimIndent()
        val blocks = AnswerBlockParser.parse(md)
        assertEquals(4, blocks.size)
        assertTrue(blocks[0] is AnswerBlock.Text)
        assertTrue(blocks[1] is AnswerBlock.Table)
        val table = blocks[1] as AnswerBlock.Table
        assertEquals(listOf("Модель", "Балл"), table.headers)
        assertEquals(2, table.rows.size)
        assertTrue(blocks[2] is AnswerBlock.Code)
        assertEquals("kotlin", (blocks[2] as AnswerBlock.Code).lang)
        assertTrue(blocks[3] is AnswerBlock.Text)
        assertTrue(AnswerBlockParser.hasRichBlocks(blocks))
    }

    @Test
    fun siteFaviconsNormalizesExtractsAndBlocksPrivateDomains() {
        assertEquals("gsmarena.com", SiteFavicons.normalizePublicDomain("https://www.GSMArena.com/news?id=1"))
        assertEquals("kotlinlang.org", SiteFavicons.normalizePublicDomain("kotlinlang.org:443/docs"))
        assertEquals(null, SiteFavicons.normalizePublicDomain("http://router.local/admin"))
        assertEquals(null, SiteFavicons.normalizePublicDomain("api.internal"))
        assertEquals(null, SiteFavicons.normalizePublicDomain("hidden.onion"))
        assertEquals(null, SiteFavicons.normalizePublicDomain("not-a-domain"))

        assertEquals(
            "https://www.google.com/s2/favicons?domain=gsmarena.com&sz=64",
            SiteFavicons.faviconUrl("https://www.gsmarena.com/page")
        )

        val textDomains = SiteFavicons.extractDomainsFromText(
            "Checking https://habr.com/ru/post/1 and http://secret.internal/x plus https://www.theverge.com/2026"
        )
        assertEquals(listOf("habr.com", "theverge.com"), textDomains)

        val sources = org.json.JSONArray()
            .put(org.json.JSONObject().put("url", "https://www.gsmarena.com/vivo").put("title", "GSMArena"))
            .put(
                org.json.JSONObject()
                    .put("summary", "См. [Android Police](https://www.androidpolice.com/review) и [Local](http://dev.local/a)")
            )
            .put(org.json.JSONObject().put("url", "https://gsmarena.com/duplicate"))
        assertEquals(listOf("gsmarena.com", "androidpolice.com"), SiteFavicons.extractDomainsFromSources(sources))
    }

    @Test
    fun siteFaviconsStackRendersBadgesSafely() {
        val ctx = RuntimeEnvironment.getApplication()
        val palette = ThemeEngine.colors(PaletteId.CLASSIC, dark = false)
        val stack = SiteFavicons.buildFaviconStack(
            ctx,
            listOf("gsmarena.com", "habr.com", "theverge.com", "androidpolice.com", "example.org"),
            palette,
            sizeDp = 22,
            maxCount = 4,
            animatePop = false
        )
        assertEquals(4, stack.childCount)
        stack.measure(
            android.view.View.MeasureSpec.makeMeasureSpec(300, android.view.View.MeasureSpec.AT_MOST),
            android.view.View.MeasureSpec.makeMeasureSpec(60, android.view.View.MeasureSpec.AT_MOST)
        )
        stack.layout(0, 0, stack.measuredWidth, stack.measuredHeight)
        val bmp = android.graphics.Bitmap.createBitmap(
            stack.measuredWidth.coerceAtLeast(1),
            stack.measuredHeight.coerceAtLeast(1),
            android.graphics.Bitmap.Config.ARGB_8888
        )
        stack.draw(android.graphics.Canvas(bmp))
        bmp.recycle()
    }

    @Test
    fun activityStatusExtractsUrlsFromSearchLines() {
        val snap = ActivityStatus.parse(
            listOf(
                "[search] сравнение камер https://www.dxomark.com/rankings",
                "[browse] gsmarena.com",
                "[browse] internal.local"
            )
        )
        assertEquals(listOf("dxomark.com", "gsmarena.com"), snap.domains)
    }
}
