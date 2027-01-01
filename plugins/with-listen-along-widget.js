const fs = require('node:fs');
const path = require('node:path');
const { withInfoPlist, withEntitlementsPlist, withXcodeProject, IOSConfig } = require('expo/config-plugins');
const plist = require('@expo/plist').default;

const targetName = 'ListenAlongWidget';

module.exports = function withListenAlongWidget(config) {
  const bundle = config.ios.bundleIdentifier;
  const group = `group.${bundle}.listenalong`;
  config = withInfoPlist(config, config => {
    config.modResults.NSSupportsLiveActivities = true;
    config.modResults.ListenAlongAppGroup = group;
    return config;
  });
  config = withEntitlementsPlist(config, config => {
    const groups = config.modResults['com.apple.security.application-groups'] ?? [];
    config.modResults['com.apple.security.application-groups'] = [...new Set([...groups, group])];
    return config;
  });
  return withXcodeProject(config, config => {
    const project = config.modResults;
    const root = config.modRequest.platformProjectRoot;
    const app = IOSConfig.XcodeUtils.getApplicationNativeTarget({ project, projectName: config.modRequest.projectName });
    const widgetFolder = path.join(root, targetName);
    fs.mkdirSync(widgetFolder, { recursive: true });
    const shared = path.join(config.modRequest.projectRoot, 'modules/listen-along/ios/ListenAlongAttributes.swift');
    const sources = path.join(config.modRequest.projectRoot, 'plugins', 'listen-along-widget');
    fs.copyFileSync(shared, path.join(widgetFolder, 'ListenAlongAttributes.swift'));
    fs.copyFileSync(path.join(sources, 'ListenAlongWidget.swift'), path.join(widgetFolder, 'ListenAlongWidget.swift'));
    fs.copyFileSync(path.join(sources, 'StopListenAlongIntent.swift'), path.join(widgetFolder, 'StopListenAlongIntent.swift'));
    for (const locale of ['en', 'lv']) {
      fs.cpSync(path.join(sources, `${locale}.lproj`), path.join(widgetFolder, `${locale}.lproj`), { recursive: true });
    }
    fs.writeFileSync(path.join(widgetFolder, 'Info.plist'), plist.build({
      CFBundleDevelopmentRegion: '$(DEVELOPMENT_LANGUAGE)',
      CFBundleDisplayName: 'Listen Along',
      CFBundleExecutable: '$(EXECUTABLE_NAME)',
      CFBundleIdentifier: '$(PRODUCT_BUNDLE_IDENTIFIER)',
      CFBundleInfoDictionaryVersion: '6.0',
      CFBundleName: '$(PRODUCT_NAME)',
      CFBundlePackageType: '$(PRODUCT_BUNDLE_PACKAGE_TYPE)',
      CFBundleShortVersionString: '$(MARKETING_VERSION)',
      CFBundleVersion: '$(CURRENT_PROJECT_VERSION)',
      ListenAlongAppGroup: group,
      NSExtension: { NSExtensionPointIdentifier: 'com.apple.widgetkit-extension' },
    }));
    fs.writeFileSync(path.join(widgetFolder, `${targetName}.entitlements`), plist.build({
      'com.apple.security.application-groups': [group],
    }));

    if (!project.pbxTargetByName(targetName)) {
      project.hash.project.objects.PBXTargetDependency ??= {};
      project.hash.project.objects.PBXContainerItemProxy ??= {};
      const target = project.addTarget(targetName, 'app_extension', targetName, `${bundle}.ListenAlongWidget`);
      project.addBuildPhase([], 'PBXSourcesBuildPhase', 'Sources', target.uuid);
      project.addBuildPhase([], 'PBXFrameworksBuildPhase', 'Frameworks', target.uuid);
      project.addBuildPhase([], 'PBXResourcesBuildPhase', 'Resources', target.uuid);
      const groupKey = project.pbxCreateGroup(targetName, targetName);
      project.addToPbxGroup(groupKey, project.getFirstProject().firstProject.mainGroup);
      const widgetSources = ['ListenAlongAttributes.swift', 'ListenAlongWidget.swift', 'StopListenAlongIntent.swift'];
      for (const file of widgetSources) {
        project.addSourceFile(file, { target: target.uuid }, groupKey);
      }
      const localized = project.pbxCreateVariantGroup('Localizable.strings');
      project.addToPbxGroup(localized, groupKey);
      for (const locale of ['en', 'lv']) {
        project.addKnownRegion(locale);
        const file = project.addResourceFile(`${locale}.lproj/Localizable.strings`, { variantGroup: true, target: target.uuid }, localized);
        project.pbxFileReferenceSection()[file.fileRef].name = locale;
      }
      const stringsFile = { uuid: project.generateUuid(), fileRef: localized, basename: 'Localizable.strings', target: target.uuid, group: 'Resources' };
      project.addToPbxBuildFileSection(stringsFile);
      project.addToPbxResourcesBuildPhase(stringsFile);
      // Compile the shared attributes and both LiveActivityIntents in the app target as well.
      // App Intents must be discoverable in the containing app to operate without opening it.
      const appFolder = path.join(root, config.modRequest.projectName);
      for (const file of ['ListenAlongAttributes.swift', 'StopListenAlongIntent.swift']) {
        fs.copyFileSync(path.join(widgetFolder, file), path.join(appFolder, file));
        IOSConfig.XcodeUtils.addBuildSourceFileToGroup({
          filepath: `${config.modRequest.projectName}/${file}`,
          groupName: config.modRequest.projectName,
          project,
          targetUuid: app.uuid,
        });
      }
      const files = project.pbxBuildFileSection();
      for (const file of Object.values(files)) {
        if (file?.fileRef === target.pbxNativeTarget.productReference) {
          file.settings = { ATTRIBUTES: ['RemoveHeadersOnCopy', 'CodeSignOnCopy'] };
        }
      }
      const configs = IOSConfig.XcodeUtils.getBuildConfigurationsForListId(project, target.pbxNativeTarget.buildConfigurationList);
      for (const [, build] of configs) {
        Object.assign(build.buildSettings, {
          INFOPLIST_FILE: `${targetName}/Info.plist`,
          CODE_SIGN_ENTITLEMENTS: `${targetName}/${targetName}.entitlements`,
          IPHONEOS_DEPLOYMENT_TARGET: '16.4',
          APPLICATION_EXTENSION_API_ONLY: 'YES',
          SWIFT_VERSION: '5.0',
          TARGETED_DEVICE_FAMILY: '"1,2"',
          MARKETING_VERSION: config.version,
          CURRENT_PROJECT_VERSION: config.ios.buildNumber ?? '1',
          PRODUCT_NAME: '"$(TARGET_NAME)"',
          GENERATE_INFOPLIST_FILE: 'NO',
        });
      }
    }
    // Refresh generated copies even on a non-clean prebuild.
    for (const file of ['ListenAlongAttributes.swift', 'StopListenAlongIntent.swift']) {
      fs.copyFileSync(path.join(widgetFolder, file), path.join(root, config.modRequest.projectName, file));
    }
    // Share the widget's localized action names with the app target. LiveActivityIntent
    // executes there, so the app also needs the same language resources.
    const widgetGroup = project.getPBXGroupByKey(project.findPBXGroupKey({ name: targetName }));
    const localized = widgetGroup.children.find(file => file.comment === 'Localizable.strings')?.value;
    if (localized) {
      const appResources = project.pbxResourcesBuildPhaseObj(app.uuid);
      const hasStrings = appResources.files.some(file => project.pbxBuildFileSection()[file.value]?.fileRef === localized);
      if (!hasStrings) {
        const stringsFile = { uuid: project.generateUuid(), fileRef: localized, basename: 'Localizable.strings', target: app.uuid, group: 'Resources' };
        project.addToPbxBuildFileSection(stringsFile);
        project.addToPbxResourcesBuildPhase(stringsFile);
      }
    }

    return config;
  });
};
