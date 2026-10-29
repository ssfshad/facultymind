import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MessageCircle, Save, RefreshCw, ExternalLink, Copy, Check, Clock } from "lucide-react";

interface DigestPreferences {
  digest_enabled: boolean;
  digest_interval_hours: number;
  digest_hour_utc: number;
}

interface TelegramSetupProps {
  telegramChatId: string | null;
  saving: boolean;
  onSave: (chatId: string) => Promise<boolean>;
  digestPrefs?: DigestPreferences;
  onSaveDigest?: (prefs: Partial<DigestPreferences>) => Promise<boolean>;
}

const TelegramSetup = ({ telegramChatId, saving, onSave, digestPrefs, onSaveDigest }: TelegramSetupProps) => {
  const [showSetup, setShowSetup] = useState(false);
  const [input, setInput] = useState("");
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  const handleSave = async () => {
    const success = await onSave(input);
    if (success) setShowSetup(false);
  };

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedCmd(text);
    setTimeout(() => setCopiedCmd(null), 2000);
  };

  const CopyButton = ({ text }: { text: string }) => (
    <button
      onClick={() => handleCopy(text)}
      className="inline-flex items-center gap-1.5 rounded-md bg-muted px-3 py-1.5 text-sm font-mono text-foreground hover:bg-muted/80 transition-colors border border-border"
    >
      {text}
      {copiedCmd === text ? <Check className="h-3.5 w-3.5 text-primary" /> : <Copy className="h-3.5 w-3.5 text-muted-foreground" />}
    </button>
  );

  // Digest settings section (shown when Telegram is linked)
  const DigestSettings = () => {
    if (!digestPrefs || !onSaveDigest || !telegramChatId) return null;

    const hours = Array.from({ length: 24 }, (_, i) => i);

    return (
      <div className="mt-3 rounded-lg border border-border bg-muted/20 p-3 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-muted-foreground" />
            <span className="text-sm font-medium text-foreground">Scheduled Digest</span>
          </div>
          <Switch
            checked={digestPrefs.digest_enabled}
            onCheckedChange={(checked) => onSaveDigest({ digest_enabled: checked })}
            disabled={saving}
          />
        </div>

        {digestPrefs.digest_enabled && (
          <div className="flex flex-wrap items-center gap-3 pl-6">
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">Every</span>
              <Select
                value={String(digestPrefs.digest_interval_hours)}
                onValueChange={(v) => onSaveDigest({ digest_interval_hours: parseInt(v) })}
                disabled={saving}
              >
                <SelectTrigger className="h-8 w-[90px] text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="6">6 hours</SelectItem>
                  <SelectItem value="12">12 hours</SelectItem>
                  <SelectItem value="24">24 hours</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {digestPrefs.digest_interval_hours >= 24 && (
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">at</span>
                <Select
                  value={String(digestPrefs.digest_hour_utc)}
                  onValueChange={(v) => onSaveDigest({ digest_hour_utc: parseInt(v) })}
                  disabled={saving}
                >
                  <SelectTrigger className="h-8 w-[100px] text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {hours.map((h) => (
                      <SelectItem key={h} value={String(h)}>
                        {String(h).padStart(2, "0")}:00 UTC
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  if (telegramChatId && !showSetup) {
    return (
      <div className="space-y-0">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Badge variant="default" className="gap-1.5">
            <MessageCircle className="h-3.5 w-3.5" />
            Telegram Linked
          </Badge>
          <code className="rounded bg-muted px-1.5 py-0.5 text-xs">{telegramChatId}</code>
          <Button
            variant="ghost"
            size="sm"
            className="h-6 text-xs"
            onClick={() => {
              setInput(telegramChatId);
              setShowSetup(true);
            }}
          >
            Change
          </Button>
        </div>
        <DigestSettings />
      </div>
    );
  }

  if (!showSetup) {
    return (
      <Button variant="outline" size="sm" onClick={() => setShowSetup(true)}>
        <MessageCircle className="mr-2 h-4 w-4" />
        Link Telegram Bot
      </Button>
    );
  }

  return (
    <div className="space-y-4 rounded-lg border border-border bg-muted/30 p-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
          <MessageCircle className="h-4 w-4" />
          Link Telegram Bot
        </h3>
        <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setShowSetup(false)}>
          Cancel
        </Button>
      </div>

      <div className="space-y-4">
        {/* Step 1 */}
        <div className="flex items-start gap-3">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary text-xs font-bold">1</div>
          <div className="space-y-1.5">
            <p className="text-sm text-foreground">
              Open <strong>@BotFather</strong> on Telegram
            </p>
            <a
              href="https://t.me/BotFather"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-md bg-primary/10 px-3 py-1.5 text-sm font-medium text-primary hover:bg-primary/20 transition-colors"
            >
              @BotFather
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>

        {/* Step 2 */}
        <div className="flex items-start gap-3">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary text-xs font-bold">2</div>
          <div className="space-y-1.5">
            <p className="text-sm text-foreground">
              Send this command to create a new bot:
            </p>
            <CopyButton text="/newbot" />
            <p className="text-xs text-muted-foreground">
              BotFather will ask you for a <strong>name</strong> (e.g. "My Email Alerts") and a <strong>username</strong> (must end in "bot", e.g. <code className="rounded bg-muted px-1 text-[11px]">my_email_alerts_bot</code>).
            </p>
          </div>
        </div>

        {/* Step 3 */}
        <div className="flex items-start gap-3">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary text-xs font-bold">3</div>
          <div className="space-y-1.5">
            <p className="text-sm text-foreground">
              Once created, BotFather will give you a <strong>Bot Token</strong>. Save it somewhere safe — you'll need it later.
            </p>
          </div>
        </div>

        {/* Step 4 */}
        <div className="flex items-start gap-3">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary text-xs font-bold">4</div>
          <div className="space-y-1.5">
            <p className="text-sm text-foreground">
              Open your new bot in Telegram and send it any message (e.g. "hello")
            </p>
          </div>
        </div>

        {/* Step 5 */}
        <div className="flex items-start gap-3">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary text-xs font-bold">5</div>
          <div className="space-y-1.5">
            <p className="text-sm text-foreground">
              Open this URL in your browser to get your <strong>Chat ID</strong>:
            </p>
            <p className="text-xs text-muted-foreground">
              Replace <code className="rounded bg-muted px-1 text-[11px]">YOUR_BOT_TOKEN</code> with the token from step 3:
            </p>
            <div className="rounded-md bg-muted px-3 py-2 text-xs font-mono text-foreground border border-border break-all">
              https://api.telegram.org/bot<span className="text-primary">YOUR_BOT_TOKEN</span>/getUpdates
            </div>
            <p className="text-xs text-muted-foreground">
              Look for <code className="rounded bg-muted px-1 text-[11px]">"chat":{`{"id":`}<strong>XXXXXXXXX</strong></code> in the response. That number is your Chat ID.
            </p>
          </div>
        </div>

        {/* Step 6 */}
        <div className="flex items-start gap-3">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary text-xs font-bold">6</div>
          <div className="space-y-1.5">
            <p className="text-sm text-foreground">
              Paste your <strong>Chat ID</strong> below:
            </p>
            <div className="flex gap-2">
              <Input
                placeholder="e.g. 1420751728"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                className="flex-1 max-w-[200px]"
              />
              <Button onClick={handleSave} disabled={saving || !input.trim()} size="sm">
                {saving ? <RefreshCw className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                Save
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default TelegramSetup;
