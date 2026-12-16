import { useRouter } from "@tanstack/react-router";
import { Button } from "@base-ui/react";

export function AuthError() {
  const router = useRouter();
  return (
    <main>
      <p role="alert">无法获取当前账号，请稍后重试。</p>
      <Button type="button" onClick={() => void router.invalidate()}>
        重试
      </Button>
    </main>
  );
}
