import { useTheme } from '@/alf';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Button, Host, Image, Menu, Section, Text } from '@expo/ui/swift-ui';
import { accessibilityLabel, buttonStyle, disabled, font, foregroundStyle, frame, lineLimit, menuIndicator, menuOrder, menuStyle } from '@expo/ui/swift-ui/modifiers';
import type { TrackMenuProps } from './track-menu';

export default function TrackMenu({ groups, triggerText, tintColor = '#FFFFFF', menuColorScheme = 'dark', title, triggerIcon = 'ellipsis' }: TrackMenuProps) {
  const { _ } = useLingui();
  const { palette } = useTheme();
  const label = triggerText ?? title ?? _(msg`More options`);
  return (
    // The surrounding React Native screen handles safe areas, including while rows scroll.
    <Host ignoreSafeArea="all" style={triggerText ? { width: '100%', minHeight: 44 } : { width: 44, height: 44 }} matchContents={triggerText ? { vertical: true } : false} alignment={triggerText ? 'leading' : 'center'} colorScheme={menuColorScheme}>
      <Menu label={triggerText ? <Text modifiers={[font({ textStyle: 'title3' }), foregroundStyle(palette.playerForeground), lineLimit(2), frame({ minHeight: 44, alignment: 'topLeading' })]}>{triggerText}</Text> :
        <Image systemName={triggerIcon} size={23} color={tintColor} modifiers={[frame({ width: 44, height: 44 }), accessibilityLabel(label)]} />}
        modifiers={[accessibilityLabel(label), menuStyle('button'), buttonStyle('plain'), menuIndicator('hidden'), menuOrder('fixed')]}>
        {groups.filter((group) => group.length).map((group, index) => (
          <Section key={index}>
            {group.map((item) => item.subtitle ? <Button key={item.label} onPress={item.onPress} modifiers={[disabled(!!item.disabled)]}>
              <Text>{item.label}</Text>
              <Text>{item.subtitle}</Text>
              <Image systemName={item.icon} />
            </Button> : <Button key={item.label} label={item.label} systemImage={item.icon} onPress={item.onPress} modifiers={[disabled(!!item.disabled)]} />)}
          </Section>
        ))}
      </Menu>
    </Host>
  );
}
