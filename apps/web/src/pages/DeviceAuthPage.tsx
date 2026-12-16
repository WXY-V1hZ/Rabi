import { Button, OTPField } from "@base-ui/react";
import { Field } from "@base-ui/react/field";
import { useEffect, useState } from "react";
import { DeviceName, UserCode } from "@rabi/contracts";
import { Effect, Exit, Option, Schema } from "effect";
import { getRouteApi } from "@tanstack/react-router";
import { ApiClient } from "../api.ts";
import { runtime } from "../runtime.ts";

const route = getRouteApi("/authenticated/device/auth");
const decodeUserCode = Schema.decodeUnknownOption(UserCode);
const decodeDeviceName = Schema.decodeUnknownOption(DeviceName);

export function parseUserCode(input: string) {
  const normalized = input
    // 转大写，去横杠
    .replace(/^([a-zA-Z0-9]{4})-/, "$1")
    .replace(/[a-z]/g, (char) => char.toUpperCase());
  return decodeUserCode(normalized);
}

export const previewDevice = Effect.fnUntraced(function* (userCode: string) {
  const api = yield* ApiClient;
  return yield* api.device
    .preview({
      payload: { userCode },
    })
    .pipe(
      Effect.map(({ deviceName }): PreviewState => ({
        _tag: "Success",
        deviceName,
      })),
      Effect.catchTag("PairingUnavailable", () =>
        Effect.succeed<PreviewState>({ _tag: "Unavailable" }),
      ),
    );
});

type PreviewState =
  | { readonly _tag: "Loading" }
  | { readonly _tag: "Success"; readonly deviceName: string }
  | { readonly _tag: "Unavailable" }
  | { readonly _tag: "Failure" };

function PairingPreview({ userCode }: { userCode: string }) {
  const [state, setState] = useState<PreviewState>({ _tag: "Loading" });
  const isLoading = state._tag === "Loading";
  useEffect(() => {
    if (!isLoading) return;
    let active = true;
    const interrupt = runtime.runCallback(previewDevice(userCode), {
      onExit(exit) {
        // 如果响应到达时 active=false 说明该请求已失效，立即返回
        if (!active) return;
        setState(Exit.isSuccess(exit) ? exit.value : { _tag: "Failure" });
      },
    });

    return () => {
      active = false;
      interrupt();
    };
  }, [userCode, isLoading]);

  switch (state._tag) {
    case "Loading":
      return <p role="status">正在获取设备信息…</p>;
    case "Failure":
      return (
        <>
          <p role="alert">获取设备信息失败</p>
          <Button type="button" onClick={() => setState({ _tag: "Loading" })}>
            重试
          </Button>
        </>
      );
    case "Success": {
      const deviceName = decodeDeviceName(state.deviceName);
      return (
        <Field.Root name="deviceName" invalid={Option.isNone(deviceName)}>
          <Field.Label>设备名称</Field.Label>
          <Field.Control
            value={state.deviceName}
            onValueChange={(value) => setState({ ...state, deviceName: value })}
          />
          <Field.Error>设备名称不能为空，且不能超过 100 个字符</Field.Error>
        </Field.Root>
      );
    }
    case "Unavailable":
      return <p role="alert">配对码不可用，请重新输入短码。</p>;
  }
}

export function DeviceAuthPage() {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const [userCode, setUserCode] = useState(() =>
    Option.getOrElse(parseUserCode(search.userCode ?? ""), () => ""),
  );
  const validUserCode = Option.getOrUndefined(parseUserCode(userCode));
  const { account } = route.useRouteContext();

  function handleUserCodeChange(value: string) {
    setUserCode(value);
    const code = Option.getOrUndefined(parseUserCode(value));
    if (value !== "" && code === undefined) return;
    if (code === search.userCode) return;
    void navigate({
      search: (prev) => ({ ...prev, userCode: code }),
      replace: true,
    });
  }
  return (
    <main>
      <h1>添加设备</h1>
      <p>当前账号：{account.providerUsername}</p>
      <Field.Root>
        <Field.Label>配对码</Field.Label>
        <OTPField.Root
          length={8}
          validationType="alphanumeric"
          normalizeValue={(value) => value.toUpperCase()}
          value={userCode}
          onValueChange={handleUserCodeChange}
          onPasteCapture={(event) => {
            const input = event.clipboardData.getData("text/plain");
            const code = parseUserCode(input);
            event.preventDefault();
            event.stopPropagation();
            if (Option.isNone(code)) return;
            handleUserCodeChange(code.value);
          }}
        >
          <OTPField.Input />
          <OTPField.Input />
          <OTPField.Input />
          <OTPField.Input />
          <OTPField.Separator />
          <OTPField.Input />
          <OTPField.Input />
          <OTPField.Input />
          <OTPField.Input />
        </OTPField.Root>
      </Field.Root>
      {validUserCode !== undefined && (
        <PairingPreview key={validUserCode} userCode={validUserCode} />
      )}
    </main>
  );
}
