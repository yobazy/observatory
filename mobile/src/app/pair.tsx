// Pairing, as Orca's phone app does it: run `observatory pair` on the
// machine, then open its link here (observatory://pair?host=…&code=…), paste
// it, or type the address and code. The token the machine gives back goes
// into the keychain.
import { useEffect, useRef, useState, type Ref } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View, type TextInputInstance } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import * as Clipboard from "expo-clipboard";
import { cleanCode, formatAddress, parseAddress, pasted, shortName } from "@/api/address";
import { hello, pair } from "@/api/api";
import { addHost, newHostId, pairedBefore, type Host } from "@/api/hosts";
import { hostsChanged, usedHost } from "@/nebula/boot";
import { getApp } from "@/nebula/store";
import { errText } from "@/nebula/client";
import { haptic } from "@/lib/haptics";
import { C, MONO, R, T } from "@/theme";
import { Button } from "@/components/Button";
import { EDGE } from "@/lib/edge";

const DEVICE_NAME = Platform.OS === "ios" ? "iPhone" : "Phone";

export default function Pair() {
  const params = useLocalSearchParams<{ host?: string; code?: string; again?: string }>();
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

  const codeBox = useRef<TextInputInstance>(null);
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
      // Paired before (it was revoked): the same machine, with what's written for its threads.
      const before = pairedBefore(getApp().hosts, where, params.again);
      const host: Host = { id: before?.id ?? newHostId(), name: before?.name ?? shortName(addr), address: where, token: paired.token, deviceId: paired.id, pairedAt: Date.now() };
      const said = await hello(host).catch(() => null);
      if (said?.name) {
        host.machine = said.name;
        if (!before) host.name = said.name;
      }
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
          Point this phone’s Camera at the code in Observatory’s Settings on your Mac, or at the one <Text style={styles.mono}>observatory pair</Text> prints in a terminal. Or paste its link, or type it here.
        </Text>

        <Button kind="line" small label="Paste link or code" onPress={() => void paste()} style={styles.paste} />

        <View style={styles.group}>
          <Field label="Address" value={address} onChange={setAddress} placeholder="pc.tailnet.ts.net:7443" keyboard="url" next={() => codeBox.current?.focus()} />
          <View style={styles.line} />
          <Field label="Code" value={code} onChange={(t) => setCode(t.toUpperCase())} placeholder="ABCD-EFGH" mono box={codeBox} next={() => void submit()} last />
          <View style={styles.line} />
          <Field label="This phone" value={name} onChange={setName} placeholder={DEVICE_NAME} next={() => void submit()} last />
        </View>
        {address && !addr ? <Text style={styles.hint}>That isn't an address: a host and port, like pc.tailnet.ts.net:7443.</Text> : null}
        <Text style={styles.hint}>It goes over your tailnet, so Tailscale needs to be on.</Text>
        {error ? (
          <Text style={styles.error} accessibilityLiveRegion="assertive">
            {error}
          </Text>
        ) : null}

        <Button label="Pair" disabled={!ready} busy={busy} busyLabel="Pairing…" onPress={() => void submit()} style={styles.go} />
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
  box,
  next,
  last,
}: {
  label: string;
  value: string;
  onChange(v: string): void;
  placeholder: string;
  keyboard?: "url";
  mono?: boolean;
  box?: Ref<TextInputInstance>;
  /** What Return does: the next field, or Pair. */
  next(): void;
  last?: boolean;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        ref={box}
        returnKeyType={last ? "go" : "next"}
        submitBehavior={last ? "blurAndSubmit" : "submit"}
        onSubmitEditing={next}
        selectionColor={C.accent}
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
  lead: { color: C.muted, fontSize: T.body, lineHeight: 22 },
  mono: { fontFamily: MONO, color: C.text },
  paste: { alignSelf: "flex-start" },
  group: { ...EDGE, backgroundColor: C.panel, borderRadius: R.card, overflow: "hidden" },
  field: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, minHeight: 50, gap: 12 },
  label: { color: C.text, fontSize: T.body, width: 92 },
  input: { flex: 1, color: C.text, fontSize: T.body, paddingVertical: 12 },
  line: { height: StyleSheet.hairlineWidth, backgroundColor: C.line, marginLeft: 16 },
  hint: { color: C.faint, fontSize: T.note, lineHeight: 18, paddingHorizontal: 4 },
  error: { color: C.error, fontSize: T.label, lineHeight: 21, paddingHorizontal: 4 },
  go: { marginTop: 6 },
});
