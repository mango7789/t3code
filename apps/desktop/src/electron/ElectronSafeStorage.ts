import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as Electron from "electron";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Local file-backed macOS OSCrypt key avoids repeated Keychain prompts on self-signed fork builds.
import * as NodeCrypto from "node:crypto";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Local file-backed macOS OSCrypt key avoids repeated Keychain prompts on self-signed fork builds.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Local file-backed macOS OSCrypt key avoids repeated Keychain prompts on self-signed fork builds.
import * as NodePath from "node:path";
import * as HostProcess from "@t3tools/shared/HostProcess";

const MAC_OSCRYPT_V10_PREFIX = Buffer.from("v10", "ascii");
const MAC_OSCRYPT_IV = Buffer.alloc(16, 0x20);

function loadLocalMacSafeStorageKey(): Buffer | null {
  try {
    const keyPath = NodePath.join(NodeOS.homedir(), ".t3", "userdata", ".safe-storage-key");
    if (!NodeFS.existsSync(keyPath)) return null;
    const secret = NodeFS.readFileSync(keyPath, "utf8").trim();
    if (!secret) return null;
    return NodeCrypto.pbkdf2Sync(secret, "saltysalt", 1003, 16, "sha1");
  } catch {
    return null;
  }
}

const electronSafeStorageErrorFields = {
  cause: Schema.Defect(),
};

export class ElectronSafeStorageAvailabilityError extends Schema.TaggedError<ElectronSafeStorageAvailabilityError>()(
  "ElectronSafeStorageAvailabilityError",
  {
    ...electronSafeStorageErrorFields,
  },
) {
  override get message(): string {
    return "Electron safe storage failed to check encryption availability.";
  }
}

export class ElectronSafeStorageEncryptError extends Schema.TaggedError<ElectronSafeStorageEncryptError>()(
  "ElectronSafeStorageEncryptError",
  {
    ...electronSafeStorageErrorFields,
  },
) {
  override get message(): string {
    return "Electron safe storage failed to encrypt a string.";
  }
}

export class ElectronSafeStorageDecryptError extends Schema.TaggedError<ElectronSafeStorageDecryptError>()(
  "ElectronSafeStorageDecryptError",
  {
    ...electronSafeStorageErrorFields,
  },
) {
  override get message(): string {
    return "Electron safe storage failed to decrypt a string.";
  }
}

export const ElectronSafeStorageError = Schema.Union([
  ElectronSafeStorageAvailabilityError,
  ElectronSafeStorageEncryptError,
  ElectronSafeStorageDecryptError,
]);
export type ElectronSafeStorageError = typeof ElectronSafeStorageError.Type;

export class ElectronSafeStorage extends Context.Service<
  ElectronSafeStorage,
  {
    readonly isEncryptionAvailable: Effect.Effect<boolean, ElectronSafeStorageAvailabilityError>;
    readonly encryptString: (
      value: string,
    ) => Effect.Effect<Uint8Array, ElectronSafeStorageEncryptError>;
    readonly decryptString: (
      value: Uint8Array,
    ) => Effect.Effect<string, ElectronSafeStorageDecryptError>;
    readonly selectedStorageBackend: Effect.Effect<Option.Option<string>>;
  }
>()("@t3tools/desktop/electron/ElectronSafeStorage") {}

/** @public */
export const make = Effect.gen(function* () {
  const platform = yield* HostProcess.Platform;
  const localMacKey = platform === "darwin" ? loadLocalMacSafeStorageKey() : null;

  return ElectronSafeStorage.of({
    isEncryptionAvailable: Effect.try({
      try: () => (localMacKey !== null ? true : Electron.safeStorage.isEncryptionAvailable()),
      catch: (cause) => new ElectronSafeStorageAvailabilityError({ cause }),
    }),
    encryptString: Effect.fn("ElectronSafeStorage.encryptString")(function (value) {
      return Effect.try({
        try: () => {
          if (localMacKey !== null) {
            const cipher = NodeCrypto.createCipheriv("aes-128-cbc", localMacKey, MAC_OSCRYPT_IV);
            return Buffer.concat([
              MAC_OSCRYPT_V10_PREFIX,
              cipher.update(value, "utf8"),
              cipher.final(),
            ]);
          }
          return Electron.safeStorage.encryptString(value);
        },
        catch: (cause) => new ElectronSafeStorageEncryptError({ cause }),
      });
    }),
    decryptString: Effect.fn("ElectronSafeStorage.decryptString")(function (value) {
      return Effect.try({
        try: () => {
          if (localMacKey !== null) {
            const buf = Buffer.from(value);
            if (buf.length > 3 && buf.subarray(0, 3).equals(MAC_OSCRYPT_V10_PREFIX)) {
              const decipher = NodeCrypto.createDecipheriv(
                "aes-128-cbc",
                localMacKey,
                MAC_OSCRYPT_IV,
              );
              return Buffer.concat([decipher.update(buf.subarray(3)), decipher.final()]).toString(
                "utf8",
              );
            }
          }
          return Electron.safeStorage.decryptString(Buffer.from(value));
        },
        catch: (cause) => new ElectronSafeStorageDecryptError({ cause }),
      });
    }),
    selectedStorageBackend: Effect.sync(() => {
      if (platform !== "linux") {
        return Option.none();
      }
      try {
        return Option.fromNullishOr(Electron.safeStorage.getSelectedStorageBackend());
      } catch {
        return Option.none();
      }
    }),
  });
});

export const layer = Layer.effect(ElectronSafeStorage, make);
