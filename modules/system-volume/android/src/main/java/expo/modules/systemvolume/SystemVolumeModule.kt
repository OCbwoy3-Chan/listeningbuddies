package expo.modules.systemvolume

import android.content.Context
import android.content.res.ColorStateList
import android.database.ContentObserver
import android.graphics.Color
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.SeekBar
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.views.ExpoView
import java.lang.ref.WeakReference
import kotlin.math.roundToInt

class SystemVolumeModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("SystemVolume")
    View(SystemVolumeView::class) {
      Prop("label") { view: SystemVolumeView, label: String ->
        view.slider.contentDescription = label
      }
      Prop("accentColor") { view: SystemVolumeView, color: String ->
        view.slider.progressTintList = ColorStateList(
          arrayOf(intArrayOf(android.R.attr.state_pressed), intArrayOf()),
          intArrayOf(Color.parseColor("#C3A6FF"), Color.parseColor(color))
        )
        view.slider.thumbTintList = ColorStateList.valueOf(Color.TRANSPARENT)
      }
    }
  }
}

class SystemVolumeView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true
  private val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
  val slider = SeekBar(context)
  private var dragStartX = 0f
  private var dragStartVolume = 0
  private val observer = object : ContentObserver(Handler(Looper.getMainLooper())) {
    override fun onChange(selfChange: Boolean) { refresh() }
  }

  init {
    gravity = Gravity.CENTER_VERTICAL
    slider.setPadding(0, 0, 0, 0)
    slider.progressBackgroundTintList = ColorStateList.valueOf(Color.argb(56, 255, 255, 255))
    addView(slider, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    slider.setOnTouchListener { view, event ->
      if (!slider.isEnabled) return@setOnTouchListener false
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          dragStartX = event.x
          dragStartVolume = audio.getStreamVolume(AudioManager.STREAM_MUSIC)
          view.parent?.requestDisallowInterceptTouchEvent(true)
          slider.isPressed = true
        }
        MotionEvent.ACTION_MOVE, MotionEvent.ACTION_UP -> {
          val delta = (event.x - dragStartX) / slider.width.coerceAtLeast(1)
          val volume = (dragStartVolume + delta * slider.max).roundToInt().coerceIn(0, slider.max)
          if (volume != audio.getStreamVolume(AudioManager.STREAM_MUSIC)) {
            audio.setStreamVolume(AudioManager.STREAM_MUSIC, volume, 0)
            refresh()
          }
          if (event.actionMasked == MotionEvent.ACTION_UP) {
            slider.isPressed = false
            view.parent?.requestDisallowInterceptTouchEvent(false)
            view.performClick()
          }
        }
        MotionEvent.ACTION_CANCEL -> {
          slider.isPressed = false
          view.parent?.requestDisallowInterceptTouchEvent(false)
        }
      }
      true
    }
    slider.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
      override fun onProgressChanged(view: SeekBar, progress: Int, fromUser: Boolean) {
        if (fromUser) {
          audio.setStreamVolume(AudioManager.STREAM_MUSIC, progress, 0)
          refresh()
        }
      }
      override fun onStartTrackingTouch(view: SeekBar) {
        parent?.requestDisallowInterceptTouchEvent(true)
      }
      override fun onStopTrackingTouch(view: SeekBar) {
        parent?.requestDisallowInterceptTouchEvent(false)
        refresh()
      }
    })
  }

  private fun refresh() {
    slider.max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
    slider.progress = audio.getStreamVolume(AudioManager.STREAM_MUSIC)
    slider.isEnabled = !audio.isVolumeFixed
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    active = WeakReference(this)
    context.contentResolver.registerContentObserver(Settings.System.CONTENT_URI, true, observer)
    refresh()
  }

  override fun onDetachedFromWindow() {
    if (active?.get() === this) active = null
    context.contentResolver.unregisterContentObserver(observer)
    super.onDetachedFromWindow()
  }

  override fun onWindowFocusChanged(hasWindowFocus: Boolean) {
    super.onWindowFocusChanged(hasWindowFocus)
    if (hasWindowFocus) refresh()
  }

  companion object {
    private var active: WeakReference<SystemVolumeView>? = null

    // Called by the host Activity only while the actual player view is attached.
    @JvmStatic
    fun handleKeyEvent(event: KeyEvent): Boolean {
      val view = active?.get() ?: return false
      if (!view.isShown || !view.hasWindowFocus() || view.audio.isVolumeFixed) return false
      val direction = when (event.keyCode) {
        KeyEvent.KEYCODE_VOLUME_UP -> AudioManager.ADJUST_RAISE
        KeyEvent.KEYCODE_VOLUME_DOWN -> AudioManager.ADJUST_LOWER
        KeyEvent.KEYCODE_VOLUME_MUTE -> AudioManager.ADJUST_TOGGLE_MUTE
        else -> return false
      }
      if (event.action == KeyEvent.ACTION_DOWN) {
        // Omitting FLAG_SHOW_UI replaces the overlay with the player's slider.
        if (direction != AudioManager.ADJUST_TOGGLE_MUTE || event.repeatCount == 0) {
          view.audio.adjustStreamVolume(AudioManager.STREAM_MUSIC, direction, 0)
          view.refresh()
        }
      }
      return true
    }
  }
}
