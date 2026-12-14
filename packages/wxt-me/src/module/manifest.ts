const MAX_NAME_LENGTH = 75;

function withSuffix(name: string, suffix: string): string {
  return name.slice(0, Math.max(0, MAX_NAME_LENGTH - suffix.length)) + suffix;
}

interface NamedManifest {
  name: string;
  short_name?: string;
}

export function applyDevName(manifest: NamedManifest, suffix: string): string | undefined {
  if (!suffix) return;
  if (manifest.name.startsWith("__MSG_")) {
    return "localized extension names (__MSG_*__) are not suffixed yet";
  }
  if (!manifest.name.endsWith(suffix)) {
    manifest.name = withSuffix(manifest.name, suffix);
  }
  if (manifest.short_name && !manifest.short_name.startsWith("__MSG_") && !manifest.short_name.endsWith(suffix)) {
    manifest.short_name = withSuffix(manifest.short_name, suffix);
  }
}

interface ConnectableManifest {
  externally_connectable?: { ids?: string[]; matches?: string[]; accepts_tls_channel_id?: boolean };
}

export function mergeExternallyConnectable(manifest: ConnectableManifest, companionId: string): void {
  const connectable = manifest.externally_connectable;
  if (!connectable) return;
  const ids = connectable.ids ?? [];
  if (ids.includes("*") || ids.includes(companionId)) return;
  connectable.ids = [...ids, companionId];
}
