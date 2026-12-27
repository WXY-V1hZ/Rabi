import { Button, OTPField } from "@base-ui/react";
import { Field } from "@base-ui/react/field";
import { AccountChanged, PairingUnavailable, UserCode } from "@rabi/contracts";
import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Navigate, useRouter } from "@tanstack/react-router";
import { Option, Schema } from "effect";
import { HttpApiError } from "effect/http-api";
import { useState } from "react";
import { PairingPreview, PairingError } from "../components/PairingPreview.tsx";
import { approveDeviceOptions } from "../mutations.ts";
import { devicePreviewOptions } from "../queries.ts";

export const Route = createFileRoute("/_authenticated/device/auth/")({
  validateSearch: (search) => ({
    userCode: typeof search.userCode === "string" ? search.userCode : undefined,
  }),
  component: DeviceAuth,
});

const decodeUserCode = Schema.decodeUnknownOption(UserCode);

function parseUserCode(input: string) {
  const normalized = input
    // 转大写，去横杠
    .replace(/^([a-zA-Z0-9]{4})-/, "$1")
    .replace(/[a-z]/g, (char) => char.toUpperCase());
  return decodeUserCode(normalized);
}

function DeviceAuth() {
  const { account } = Route.useRouteContext();
  return <DeviceConfirmation key={account.userId} />;
}

function DeviceConfirmation() {
  const { account } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [userCode, setUserCode] = useState(() =>
    Option.getOrElse(parseUserCode(search.userCode ?? ""), () => ""),
  );
  const validUserCode = Option.getOrUndefined(parseUserCode(userCode));
  const options = approveDeviceOptions(account.userId, validUserCode);
  const approval = useMutation(options);
  const filter = { mutationKey: options.mutationKey, exact: true };
  const isSubmitting = useIsMutating(filter) > 0;

  function handleUserCodeChange(value: string) {
    if (isSubmitting) return;
    approval.reset();
    setUserCode(value);
    const code = Option.getOrUndefined(parseUserCode(value));
    if (value !== "" && code === undefined) return;
    if (code === search.userCode) return;
    void navigate({
      search: (prev) => ({ ...prev, userCode: code }),
      replace: true,
    });
  }

  function handleApprove(deviceName: string) {
    if (validUserCode === undefined || isSubmitting) return;
    // Mutation observers notify React asynchronously, even for back-to-back clicks.
    if (queryClient.isMutating(filter)) return;
    approval.mutate(
      { userCode: validUserCode, deviceName, expectedUserId: account.userId },
      {
        // Only the still-mounted confirmation may initiate account recovery.
        onError(error) {
          if (!(error instanceof AccountChanged)) return;
          queryClient.removeQueries({
            queryKey: devicePreviewOptions(account.userId, validUserCode).queryKey,
            exact: true,
          });
          void router.invalidate().then(approval.reset);
        },
      },
    );
  }

  if (approval.isSuccess) return <Navigate to="/device/auth/approved" replace />;
  if (approval.error instanceof AccountChanged) {
    return (
      <main>
        <h1>添加设备</h1>
        <p role="status">当前账号已变化，正在重新获取设备信息…</p>
      </main>
    );
  }
  const pairingError =
    approval.error instanceof PairingUnavailable ||
    approval.error instanceof HttpApiError.Unauthorized
      ? approval.error
      : null;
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
          disabled={isSubmitting}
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
      {validUserCode !== undefined &&
        (pairingError ? (
          <PairingError error={pairingError} userCode={validUserCode} />
        ) : (
          <PairingPreview
            key={validUserCode}
            userId={account.userId}
            userCode={validUserCode}
            isSubmitting={isSubmitting}
            onApprove={handleApprove}
          />
        ))}
      {approval.isError && !pairingError && <p role="alert">添加设备失败，请重试。</p>}
      <Button type="button" disabled={isSubmitting} onClick={() => void navigate({ to: "/" })}>
        取消
      </Button>
    </main>
  );
}
