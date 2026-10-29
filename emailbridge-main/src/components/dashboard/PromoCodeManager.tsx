import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "sonner";
import { Gift, Ticket } from "lucide-react";
import { useCredits } from "@/hooks/useCredits";

interface Props {
  onCreditsChange?: () => void;
}

const PromoCodeManager = ({ onCreditsChange }: Props) => {
  const { redeemPromoCode } = useCredits();
  const [redeemInput, setRedeemInput] = useState("");
  const [redeeming, setRedeeming] = useState(false);

  const handleRedeem = async () => {
    if (!redeemInput.trim()) return;
    setRedeeming(true);
    const result = await redeemPromoCode(redeemInput);
    setRedeeming(false);
    if (result.success) {
      toast.success(result.message);
      setRedeemInput("");
      onCreditsChange?.();
    } else {
      toast.error(result.message);
    }
  };

  return (
    <Card className="mb-6">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Gift className="h-5 w-5 text-primary" />
          Redeem Promo Code
        </CardTitle>
      </CardHeader>
      <CardContent>
        <p className="mb-3 text-sm text-muted-foreground">
          Have a promo code? Enter it below to add credits to your account.
        </p>
        <div className="flex gap-2">
          <Input
            placeholder="EB-XXXXXX"
            value={redeemInput}
            onChange={(e) => setRedeemInput(e.target.value.toUpperCase())}
            className="flex-1 max-w-[200px] font-mono"
          />
          <Button onClick={handleRedeem} disabled={redeeming || !redeemInput.trim()} size="sm">
            <Ticket className="mr-1 h-4 w-4" />
            Redeem
          </Button>
        </div>
      </CardContent>
    </Card>
  );
};

export default PromoCodeManager;
