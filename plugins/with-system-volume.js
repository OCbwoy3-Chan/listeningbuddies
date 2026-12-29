const { withMainActivity } = require('expo/config-plugins');

// Generated native projects remain untouched; inject this override at prebuild.
module.exports = function withSystemVolume(config) {
  return withMainActivity(config, (config) => {
    const activity = config.modResults;
    const marker = 'expo.modules.systemvolume.SystemVolumeView.handleKeyEvent';
    if (activity.contents.includes(marker)) return config;
    const declaration = /class MainActivity\s*:\s*ReactActivity\(\)\s*\{/;
    if (activity.language !== 'kt' || !declaration.test(activity.contents)) {
      throw new Error('System volume: unsupported MainActivity template');
    }
    activity.contents = activity.contents.replace(declaration, (match) => `${match}
  override fun dispatchKeyEvent(event: android.view.KeyEvent): Boolean {
    if (${marker}(event)) return true
    return super.dispatchKeyEvent(event)
  }
`);
    return config;
  });
};
