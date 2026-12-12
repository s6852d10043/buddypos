// src/components/FloatingInput.js
import React, { useState, useRef, useEffect } from 'react';
import {
  Animated,
  StyleSheet,
  Text,
  TextInput,
  View,
  Platform,
} from 'react-native';
import Icon from '../theme/Icon';
import { colors } from '../theme';

export default function FloatingInput({
  label,
  icon,
  required = false,
  value = '',
  onChangeText,
  multiline = false,
  keyboardType,
  maxLength,
  autoCapitalize,
  secureTextEntry = false,
  autoCorrect = true,
  rightAccessory = null,
  style,
}) {
  const [focused, setFocused] = useState(false);
  const isFloating = focused || String(value).length > 0;
  const anim = useRef(new Animated.Value(isFloating ? 1 : 0)).current;

  useEffect(() => {
    Animated.timing(anim, {
      toValue: isFloating ? 1 : 0,
      duration: 160,
      useNativeDriver: false,
    }).start();
  }, [isFloating, anim]);

  const labelTop = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [multiline ? 15 : 14, -9],
  });

  const labelLeft = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [icon ? 38 : 10, 10],
  });

  const labelFontSize = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [14.5, 12],
  });

  return (
    <View style={[styles.wrapper, style]}>
      <View
        style={[
          styles.box,
          multiline && styles.boxMultiline,
          focused && styles.boxFocused,
        ]}
      >
        <Animated.View
          pointerEvents="none"
          style={[
            styles.labelWrap,
            { top: labelTop, left: labelLeft },
          ]}
        >
          <Animated.Text
            style={[
              styles.labelText,
              {
                fontSize: labelFontSize,
                color: focused ? colors.primary : isFloating ? colors.textSecondary : colors.textMuted,
              },
            ]}
          >
            {label}
            {required ? <Text style={styles.asterisk}> *</Text> : null}
          </Animated.Text>
        </Animated.View>

        <View style={[styles.inputRow, multiline && styles.inputRowMultiline]}>
          {icon ? (
            <View style={[styles.iconWrap, multiline && styles.iconWrapMultiline]}>
              <Icon
                name={icon}
                size={18}
                color={focused ? colors.primary : colors.textMuted}
              />
            </View>
          ) : null}

          <TextInput
            style={[styles.input, multiline && styles.inputMultiline]}
            value={value}
            onChangeText={onChangeText}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            multiline={multiline}
            keyboardType={keyboardType}
            maxLength={maxLength}
            autoCapitalize={autoCapitalize}
            secureTextEntry={secureTextEntry}
            autoCorrect={autoCorrect}
            textAlignVertical={multiline ? 'top' : 'center'}
          />

          {rightAccessory}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    marginBottom: 14,
  },
  box: {
    position: 'relative',
    minHeight: 50,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    borderRadius: 12,
    paddingHorizontal: 12,
    justifyContent: 'center',
  },
  boxMultiline: {
    minHeight: 84,
    justifyContent: 'flex-start',
    paddingTop: 14,
    paddingBottom: 10,
  },
  boxFocused: {
    borderColor: colors.primary,
    ...Platform.select({
      web: {
        boxShadow: '0 0 0 3px rgba(5, 150, 105, 0.12)',
      },
      default: {},
    }),
  },
  labelWrap: {
    position: 'absolute',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 5,
    zIndex: 2,
  },
  labelText: {
    fontWeight: '600',
  },
  asterisk: {
    color: colors.danger,
    fontWeight: '700',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  inputRowMultiline: {
    alignItems: 'flex-start',
  },
  iconWrap: {
    width: 24,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
  },
  iconWrapMultiline: {
    marginTop: 2,
  },
  input: {
    flex: 1,
    minWidth: 0,
    fontSize: 15,
    color: colors.text,
    paddingVertical: 10,
    ...Platform.select({
      web: {
        outlineStyle: 'none',
      },
      default: {},
    }),
  },
  inputMultiline: {
    minHeight: 60,
    paddingVertical: 0,
  },
});
