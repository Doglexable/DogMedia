import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Dialog } from "react-native-ui-lib";
import { useTheme } from "../theme";

let presentAlert = null;
const pendingAlerts = [];

export function showAppAlert(title, message, actions = [{ text: "OK" }]) {
  pendingAlerts.push({ title, message, actions });
  presentAlert?.();
}

export function AppAlertHost() {
  const { colors } = useTheme();
  const [alert, setAlert] = useState(null);

  useEffect(() => {
    presentAlert = () => setAlert((current) => current || pendingAlerts.shift() || null);
    presentAlert();
    return () => { presentAlert = null; };
  }, []);

  const close = (action) => {
    setAlert(pendingAlerts.shift() || null);
    action?.onPress?.();
  };

  return (
    <Dialog
      centerV
      centerH
      visible={Boolean(alert)}
      ignoreBackgroundPress
      containerStyle={[styles.dialog, { backgroundColor: colors.card, borderColor: colors.cardBorder }]}
    >
      <View accessibilityRole="alert" style={styles.content}>
        <Text style={[styles.title, { color: colors.text }]}>{alert?.title}</Text>
        {!!alert?.message && <Text style={[styles.message, { color: colors.muted }]}>{alert.message}</Text>}
        <View style={styles.actions}>
          {alert?.actions?.map((action, index) => (
            <Pressable
              key={`${action.text}-${index}`}
              accessibilityRole="button"
              onPress={() => close(action)}
              style={[styles.button, { borderColor: colors.cardBorder }, action.style !== "cancel" && { backgroundColor: colors.primary, borderColor: colors.primary }]}
            >
              <Text style={{ color: action.style === "cancel" ? colors.text : colors.white, fontWeight: "700" }}>{action.text}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    </Dialog>
  );
}

const styles = StyleSheet.create({
  dialog: { width: "88%", maxWidth: 420, alignSelf: "center", borderWidth: 1, borderRadius: 18 },
  content: { padding: 22, gap: 12 },
  title: { fontSize: 19, fontWeight: "800" },
  message: { fontSize: 14, lineHeight: 21 },
  actions: { flexDirection: "row", justifyContent: "flex-end", flexWrap: "wrap", gap: 8, marginTop: 8 },
  button: { minWidth: 76, minHeight: 40, paddingHorizontal: 14, alignItems: "center", justifyContent: "center", borderRadius: 10, borderWidth: 1 },
});
