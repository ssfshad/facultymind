import { useEffect, useState, useRef, useCallback } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useGmailConnect } from "@/hooks/useGmailConnect";
import { useAuth } from "@/hooks/useAuth";

const GmailCallback = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { session, loading: authLoading } = useAuth();
  const { exchangeCode } = useGmailConnect();
  const [status, setStatus] = useState<"processing" | "success" | "error">(
    "processing"
  );
  const [errorMsg, setErrorMsg] = useState("");
  const exchangedRef = useRef(false);

  const handleCallback = useCallback(async () => {
    if (exchangedRef.current) return;
    if (!session) return; // Wait for session
    exchangedRef.current = true;

    const code = searchParams.get("code");
    const error = searchParams.get("error");

    if (error) {
      setStatus("error");
      setErrorMsg(`Google authorization failed: ${error}`);
      setTimeout(() => navigate("/dashboard"), 3000);
      return;
    }

    if (!code) {
      setStatus("error");
      setErrorMsg("No authorization code received");
      setTimeout(() => navigate("/dashboard"), 3000);
      return;
    }

    const success = await exchangeCode(code);
    if (success) {
      setStatus("success");
      setTimeout(() => navigate("/dashboard"), 1500);
    } else {
      setStatus("error");
      setErrorMsg("Failed to exchange authorization code");
      setTimeout(() => navigate("/dashboard"), 3000);
    }
  }, [searchParams, navigate, exchangeCode, session]);

  useEffect(() => {
    handleCallback();
  }, [handleCallback]);

  // If auth loading takes too long or no session after loading, show error
  useEffect(() => {
    if (!authLoading && !session) {
      const timeout = setTimeout(() => {
        if (!exchangedRef.current) {
          setStatus("error");
          setErrorMsg("Not signed in. Please sign in first.");
          setTimeout(() => navigate("/"), 3000);
        }
      }, 3000);
      return () => clearTimeout(timeout);
    }
  }, [authLoading, session, navigate]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background">
      <div className="text-center">
        {status === "processing" && (
          <>
            <div className="mx-auto mb-4 h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
            <p className="text-muted-foreground">
              Connecting your Gmail account...
            </p>
          </>
        )}
        {status === "success" && (
          <>
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
              ✓
            </div>
            <p className="font-medium text-foreground">Gmail connected!</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Redirecting to dashboard...
            </p>
          </>
        )}
        {status === "error" && (
          <>
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
              ✗
            </div>
            <p className="font-medium text-foreground">Connection failed</p>
            <p className="mt-1 text-sm text-muted-foreground">{errorMsg}</p>
          </>
        )}
      </div>
    </div>
  );
};

export default GmailCallback;
