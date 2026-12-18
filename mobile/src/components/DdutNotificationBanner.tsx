import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Platform, Image } from 'react-native';
import type { DdutNotificationItem } from '../api';

interface Props {
  items: DdutNotificationItem[];
  onDismiss: (id: string) => void;
  onMarkDone?: (item: DdutNotificationItem) => void;
}

/**
 * DDUT-style frosted glass notification banner overlay.
 */
export function DdutNotificationBanner({ items, onDismiss, onMarkDone }: Props) {
  if (items.length === 0) return null;

  return (
    <View style={styles.wrapper} pointerEvents="box-none">
      {items.map((item) => (
        <View
          key={item.id}
          style={[
            styles.pill,
            Platform.OS === 'web'
              ? ({ backdropFilter: 'blur(18px)', WebkitBackdropFilter: 'blur(18px)' } as any)
              : null,
          ]}
        >
          <Image
            source={require('../../assets/smartweek-logo.png')}
            style={styles.appIcon}
          />

          <View style={styles.content}>
            <View style={styles.headerRow}>
              <Text style={styles.title} numberOfLines={1} ellipsizeMode="tail">
                {item.title}
              </Text>
              <Text style={styles.time}>{item.timeLabel}</Text>
            </View>
            <Text style={styles.body} numberOfLines={2}>
              {item.body}
            </Text>

            <View style={styles.actionsRow}>
              {item.eventId && onMarkDone ? (
                <TouchableOpacity
                  onPress={() => onMarkDone(item)}
                  style={styles.doneBtn}
                  activeOpacity={0.8}
                >
                  <Text style={styles.doneBtnText}>✓ Đánh dấu xong</Text>
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity
                onPress={() => onDismiss(item.id)}
                style={styles.dismissBtn}
                activeOpacity={0.75}
              >
                <Text style={styles.dismissBtnText}>Đóng</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    top: Platform.OS === 'ios' ? 8 : 10,
    left: 12,
    right: 12,
    zIndex: 999,
    gap: 8,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(34, 46, 65, 0.94)',
    borderRadius: 26,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.28)',
    paddingVertical: 12,
    paddingHorizontal: 14,
    shadowColor: '#000',
    shadowOpacity: 0.36,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 12,
  },
  appIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#164EB6',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  appIconText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 15,
    letterSpacing: -0.3,
  },
  content: {
    flex: 1,
    minWidth: 0,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 8,
  },
  title: {
    flex: 1,
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
  },
  time: {
    color: 'rgba(255, 255, 255, 0.72)',
    fontSize: 12,
    fontWeight: '500',
  },
  body: {
    color: 'rgba(255, 255, 255, 0.92)',
    fontSize: 13,
    marginTop: 2,
    lineHeight: 18,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 7,
  },
  doneBtn: {
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  doneBtnText: {
    color: '#A7F3D0',
    fontSize: 11,
    fontWeight: '600',
  },
  dismissBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  dismissBtnText: {
    color: 'rgba(255, 255, 255, 0.78)',
    fontSize: 11,
    fontWeight: '500',
  },
});
