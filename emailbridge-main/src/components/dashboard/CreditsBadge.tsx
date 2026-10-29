import { Zap } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { useCredits } from "@/hooks/useCredits";
import { useImperativeHandle, forwardRef } from "react";

export interface CreditsBadgeRef {
  refetch: () => void;
}

const CreditsBadge = forwardRef<CreditsBadgeRef>((_, ref) => {
  const { credits, loading, refetch } = useCredits();

  useImperativeHandle(ref, () => ({ refetch }), [refetch]);

  if (loading || !credits) return null;

  const low = credits.credits_remaining <= 5;

  return (
    <Badge variant={low ? "destructive" : "secondary"} className="gap-1.5">
      <Zap className="h-3.5 w-3.5" />
      {credits.credits_remaining} credits
    </Badge>
  );
});

CreditsBadge.displayName = "CreditsBadge";

export default CreditsBadge;
