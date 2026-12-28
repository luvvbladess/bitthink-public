package space.bitsync.android

import android.os.Build
import android.view.HapticFeedbackConstants
import android.view.View

/** Crisp native tactile feedback matching flagship iOS/Android AI apps. Zero overhead. */
object Haptics {
    fun tick(view: View?) {
        view ?: return
        runCatching { view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK) }
    }

    fun tap(view: View?) {
        view ?: return
        runCatching {
            val code = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) HapticFeedbackConstants.CONTEXT_CLICK
            else HapticFeedbackConstants.VIRTUAL_KEY
            view.performHapticFeedback(code)
        }
    }

    fun confirm(view: View?) {
        view ?: return
        runCatching {
            val code = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) HapticFeedbackConstants.CONFIRM
            else HapticFeedbackConstants.VIRTUAL_KEY
            view.performHapticFeedback(code)
        }
    }

    fun longPress(view: View?) {
        view ?: return
        runCatching { view.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS) }
    }
}
