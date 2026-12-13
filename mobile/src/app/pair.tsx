// Pairing, as Orca's phone app does it: run `observatory pair` on the
// machine, then open its link here (observatory://pair?host=…&code=…), paste
// it, or type the address and code. The token the machine gives back goes
// into the keychain.
import { useEffect, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import * as Clipboard from "expo-clipboard";
import { cleanCode, formatAddress, parseAddress, pasted, shortName } from "@/api/address";
import { hello, pair } from "@/api/api";
import { addHost, newHostId, type Host } from "@/api/hosts";
import { hostsChanged, usedHost } from "@/nebula/boot";
import { errText } from "@/nebula/client";
import { haptic } from "@/lib/haptics";
import { C, MONO, R } from "@/theme";

const DEVICE_NAME = Platform.OS === "ios" ? "iPhone" : "Phone";

export default function Pair() {
  const params = useLocalSearchParams<{ host?: string; code?: string }>();
  const [address, setAddress] = useState(params.host ?? "");
  const [code, setCode] = useState(params.code ? cleanCode(params.code) : "");
  const [name, setName] = useState(DEVICE_NAME);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // A link opened while this screen is up fills it in afresh.
  useEffect(() => {
    if (params.host) setAddress(params.host);
    if (params.code) setCode(cleanCode(params.code));
  }, [params.host, params.code]);

  const addr = parseAddress(address);
  const ready = !!addr && cleanCode(code).length >= 4 && !busy;

  const paste = async () => {
    const text = await Clipboard.getStringAsync().catch(() => "");
    const got = pasted(text);
    if (!got) {
      haptic.warn();
      setError("The clipboard has no pairing link or code.");
      return;
    }
    haptic.tap();
    setError("");
    if (got.address) setAddress(got.address);
    if (got.code) setCode(got.code);
  };

  const submit = async () => {
    if (!addr || !ready) return;
    setBusy(true);
    setError("");
    try {
      const where = formatAddress(addr);
      const paired = await pair(where, cleanCode(code), name.trim() || DEVICE_NAME);
      const host: Host = { id: newHostId(), name: shortName(addr), address: where, token: paired.token, deviceId: paired.id, pairedAt: Date.now() };
      const said = await hello(host).catch(() => null);
      if (said?.name) host.name = host.machine = said.name;
      hostsChanged(await addHost(host));
      usedHost(host.id);
      haptic.ok();
      router.dismissTo("/");
    } catch (e) {
      haptic.warn();
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={styles.wrap} keyboardShouldPersistTaps="handled">
        <Text style={styles.lead}>
          On the machine, run <Text style={styles.mono}>observatory pair</Text>. Open the link it shows on this phone, or enter its address and code.
        </Text>

        <Pressable onPress={() => void paste()} hitSlop={{ top: 4, bottom: 4 }} style={({ pressed }) => [styles.paste, pressed && { opacity: 0.8 }]} accessibilityRole="button">
          <Text style={styles.pasteText}>Paste link or code</Text>
        </Pressable>

        <View style={styles.group}>
          <Field label="Address" value={address} onChange={setAddress} placeholder="pc.tailnet.ts.net:7443" keyboard="url" />
          <View style={styles.line} />
          <Field label="Code" value={code} onChange={(t) => setCode(t.toUpperCase())} placeholder="ABCD-EFGH" mono />
          <View style={styles.line} />
          <Field label="This phone" value={name} onChange={setName} placeholder={DEVICE_NAME} />
        </View>
        {address && !addr ? <Text style={styles.hint}>That isn't an address: a host and port, like pc.tailnet.ts.net:7443.</Text> : null}
        <Text style={styles.hint}>It goes over your tailnet, so Tailscale needs to be on.</Text>
        {error ? (
          <Text style={styles.error} accessibilityLiveRegion="assertive">
            {error}
          </Text>
        ) : null}

        <Pressable
          disabled={!ready}
          onPress={() => void submit()}
          style={({ pressed }) => [styles.go, !ready && { opacity: 0.4 }, pressed && { opacity: 0.85 }]}
          accessibilityRole="button"
          accessibilityState={{ disabled: !ready, busy }}
        >
          {busy ? <ActivityIndicator color={C.accentInk} /> : <Text style={styles.goText}>Pair</Text>}
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  keyboard,
  mono,
}: {
  label: string;
  value: string;
  onChange(v: string): void;
  placeholder: string;
  keyboard?: "url";
  mono?: boolean;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={C.faint}
        style={[styles.input, mono && styles.mono]}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType={keyboard === "url" ? "url" : "default"}
        accessibilityLabel={label}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 20, gap: 14 },
  lead: { color: C.muted, fontSize: 16, lineHeight: 22 },
  mono: { fontFamily: MONO, color: C.text },
  paste: { alignSelf: "flex-start", borderRadius: R.pill, borderWidth: 1, borderColor: C.accent, paddingHorizontal: 16, paddingVertical: 9 },
  pasteText: { color: C.accent, fontSize: 15, fontWeight: "600" },
  group: { backgroundColor: C.panel, borderRadius: R.card, overflow: "hidden" },
  field: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, minHeight: 50, gap: 12 },
  label: { color: C.text, fontSize: 16, width: 92 },
  input: { flex: 1, color: C.text, fontSize: 16, paddingVertical: 12 },
  line: { height: StyleSheet.hairlineWidth, backgroundColor: C.line, marginLeft: 16 },
  hint: { color: C.faint, fontSize: 13, lineHeight: 18, paddingHorizontal: 4 },
  error: { color: C.error, fontSize: 15, lineHeight: 21, paddingHorizontal: 4 },
  go: { backgroundColor: C.accent, borderRadius: R.pill, alignItems: "center", justifyContent: "center", minHeight: 50, marginTop: 6 },
  goText: { color: C.accentInk, fontSize: 17, fontWeight: "700" },
});
