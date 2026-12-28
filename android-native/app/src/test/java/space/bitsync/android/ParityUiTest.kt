package space.bitsync.android

import org.robolectric.RuntimeEnvironment
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ParityUiTest {
    @Test
    fun slidingModeSwitchTogglesStateAndCallback() {
        val ctx = RuntimeEnvironment.getApplication()
        var last = false
        var calls = 0
        val sw = SlidingModeSwitch(ctx, "Чат", "Оркестратор", initialRight = false) { right ->
            last = right; calls++
        }
        assertFalse(sw.isRight)
        sw.setSelected(true, notify = true, animate = false)
        assertTrue(sw.isRight)
        assertTrue(last)
        assertEquals(1, calls)
        sw.setSelected(false, notify = true, animate = false)
        assertFalse(sw.isRight)
        assertFalse(last)
        assertEquals(2, calls)
    }

    @Test
    fun appearanceAndEcosystemScreensRenderWithoutCrashing() {
        val controller = Robolectric.buildActivity(MainActivity::class.java).setup()
        val activity = controller.get()
        activity.showAppearance()
        assertEquals("Внешний вид", findTitle(activity))
        activity.showEcosystemHub()
        assertEquals("Интеграции и навыки", findTitle(activity))
        controller.pause().stop().destroy()
    }

    private fun findTitle(activity: MainActivity): String {
        val toolbar = (0 until activity.content.childCount)
            .map { activity.content.getChildAt(it) }
            .filterIsInstance<com.google.android.material.appbar.MaterialToolbar>()
            .firstOrNull()
        return toolbar?.title?.toString().orEmpty()
    }
}
