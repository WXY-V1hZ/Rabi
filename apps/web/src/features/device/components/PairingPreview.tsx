import { Button } from "@base-ui/react";
import { Field } from "@base-ui/react/field";
import { DeviceName, PairingUnavailable } from "@rabi/contracts";
import { useQuery } from "@tanstack/react-query";
import { Navigate } from "@tanstack/react-router";
import { Option, Schema } from "effect";
import { HttpApiError } from "effect/http-api";
import { useState } from "react";
import { devicePreviewOptions } from "../queries.ts";

const decodeDeviceName = Schema.decodeUnknownOption(DeviceName);

interface FormActions {
  isSubmitting: boolean;
  onApprove: (deviceName: string) => void;
}

export function PairingError({
  error,
  userCode,
}: {
  error: HttpApiError.Unauthorized | PairingUnavailable;
  userCode: string;
}) {
  if (error instanceof HttpApiError.Unauthorized) {
    return (
      <Navigate
        to="/login"
        search={{
          redirect: `/device/auth?userCode=${userCode}`,
          loginError: undefined,
        }}
        replace
      />
    );
  }
  return <p role="alert">配对码不可用，请重新输入。</p>;
}

export function PairingPreview({
  userId,
  userCode,
  ...actions
}: FormActions & {
  userId: string;
  userCode: string;
}) {
  const preview = useQuery(devicePreviewOptions(userId, userCode));
  if (preview.isPending) return <p role="status">正在获取设备信息…</p>;
  if (preview.isError) {
    const { error } = preview;
    if (error instanceof HttpApiError.Unauthorized || error instanceof PairingUnavailable) {
      return <PairingError error={error} userCode={userCode} />;
    }
    return (
      <>
        <p role="alert">获取设备信息失败</p>
        <Button type="button" onClick={() => void preview.refetch()}>
          重试
        </Button>
      </>
    );
  }
  return <PairingForm initialName={preview.data.deviceName} {...actions} />;
}

function PairingForm({
  initialName,
  isSubmitting,
  onApprove,
}: FormActions & { initialName: string }) {
  const [name, setName] = useState(initialName);
  const deviceName = decodeDeviceName(name);
  return (
    <>
      <Field.Root name="deviceName" invalid={Option.isNone(deviceName)}>
        <Field.Label>设备名称</Field.Label>
        <Field.Control disabled={isSubmitting} value={name} onValueChange={setName} />
        <Field.Error>设备名称不能为空，且不能超过 100 个字符</Field.Error>
      </Field.Root>
      <Button
        type="button"
        disabled={isSubmitting || Option.isNone(deviceName)}
        onClick={() => {
          if (Option.isSome(deviceName)) onApprove(deviceName.value);
        }}
      >
        {isSubmitting ? "正在添加…" : "添加设备"}
      </Button>
    </>
  );
}
