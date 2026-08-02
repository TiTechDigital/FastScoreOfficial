import { View, Text, TextInput, StyleSheet } from 'react-native';
import { colors, fonts } from '../theme';

type Props = {
  label: string;
  value?: string;
  onChangeText?: (t: string) => void;
  placeholder?: string;
  secure?: boolean;
  keyboardType?: 'default' | 'email-address';
};

export default function Field({ label, value, onChangeText, placeholder, secure, keyboardType = 'default' }: Props) {
  return (
    <View>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor="#B9C3D1"
        secureTextEntry={secure}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType={keyboardType}
        style={styles.input}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 11, color: colors.grey, fontFamily: fonts.semibold, letterSpacing: 0.9, textTransform: 'uppercase', marginBottom: 6 },
  input: {
    height: 48, borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 14,
    fontSize: 15, fontFamily: fonts.regular, color: colors.ink, marginBottom: 16,
  },
});
