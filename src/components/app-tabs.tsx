import { useLingui } from '@lingui/react';
import { NativeTabs } from 'expo-router/native-tabs';
import { Platform } from 'react-native';

import { useTheme } from '@/alf';
import { pageMessages } from '@/i18n/messages';
import MiniPlayer from './mini-player';

export default function AppTabs() {
  const t = useTheme();
  const { _ } = useLingui();

  return (
    <NativeTabs tintColor={t.palette.accent} minimizeBehavior="onScrollDown">
      {Platform.OS === 'ios' && (
        <NativeTabs.BottomAccessory>
          <PlayerAccessory />
        </NativeTabs.BottomAccessory>
      )}
      <NativeTabs.Trigger name="(home)">
        <NativeTabs.Trigger.Icon sf={{ default: 'house', selected: 'house.fill' }} md="home" />
        <NativeTabs.Trigger.Label>{_(pageMessages.home)}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="community">
        <NativeTabs.Trigger.Icon sf="globe" md="public" />
        <NativeTabs.Trigger.Label>{_(pageMessages.community)}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="friends">
        <NativeTabs.Trigger.Icon sf="person.2.fill" md="groups" />
        <NativeTabs.Trigger.Label>{_(pageMessages.friends)}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="library">
        <NativeTabs.Trigger.Icon sf="music.note.list" md="library_music" />
        <NativeTabs.Trigger.Label>{_(pageMessages.library)}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="search" role="search">
        <NativeTabs.Trigger.Icon sf="magnifyingglass" md="search" />
        <NativeTabs.Trigger.Label>{_(pageMessages.search)}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}

function PlayerAccessory() {
  const placement = NativeTabs.BottomAccessory.usePlacement();
  return <MiniPlayer compact={placement === 'inline'} />;
}

