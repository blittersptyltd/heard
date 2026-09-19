import { StatusBar } from 'expo-status-bar'
import { StyleSheet, Text, View } from 'react-native'
import { HEARD_GROUP_KINDS } from '@heard/core'
import { APP_NAME } from './src/app'

export default function App() {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>{APP_NAME}</Text>
      <Text style={styles.subtitle}>Group kinds: {HEARD_GROUP_KINDS.join(', ')}</Text>
      <StatusBar style="auto" />
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  title: { fontSize: 32, fontWeight: '600' },
  subtitle: { fontSize: 14, color: '#6b7280' },
})
