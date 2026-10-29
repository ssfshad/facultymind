import { motion } from "framer-motion";
import { Check, Zap, MessageCircle } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";

const packs = [
  { credits: 50, price: "Free", label: "Starter", desc: "Get started — 50 emails processed free", highlight: false },
  { credits: 200, price: "$1.99", label: "Builder", desc: "For side-hustlers processing more mail", highlight: false },
  { credits: 500, price: "$3.99", label: "Pro", desc: "Best value — power users & small teams", highlight: true },
  { credits: 2000, price: "$9.99", label: "Enterprise", desc: "High-volume email triage at scale", highlight: false },
];

const CONTACT_LINKS = {
  facebook: "https://www.facebook.com/ssfshad/",
  instagram: "https://www.instagram.com/ssfshad/",
};

const PricingSection = () => {
  const { signInWithGoogle } = useAuth();

  return (
    <section id="pricing" className="px-4 py-20">
      <div className="mx-auto max-w-5xl">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          className="mb-12 text-center"
        >
          <Badge variant="secondary" className="mb-4">
            <Zap className="mr-1 h-3 w-3" /> Credit-based pricing
          </Badge>
          <h2 className="mb-3 text-3xl font-bold text-foreground">
            Pay only for what you use
          </h2>
          <p className="mx-auto max-w-lg text-muted-foreground">
            1 credit = 1 email processed (AI summary + categorization + Telegram alert).
            Start free, scale when you need to.
          </p>
        </motion.div>

        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {packs.map((pack, i) => (
            <motion.div
              key={pack.label}
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: i * 0.1, duration: 0.5 }}
            >
              <Card
                className={`relative h-full ${
                  pack.highlight
                    ? "border-primary shadow-lg shadow-primary/10"
                    : "border-border/60"
                }`}
              >
                {pack.highlight && (
                  <div className="absolute -top-3 left-1/2 -translate-x-1/2">
                    <Badge className="bg-primary text-primary-foreground">Most popular</Badge>
                  </div>
                )}
                <CardHeader className="pb-2">
                  <CardTitle className="text-lg">{pack.label}</CardTitle>
                  <div className="flex items-baseline gap-1">
                    <span className="text-3xl font-extrabold text-foreground">{pack.price}</span>
                    {pack.price !== "Free" && (
                      <span className="text-sm text-muted-foreground">one-time</span>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <p className="text-sm text-muted-foreground">{pack.desc}</p>
                  <ul className="space-y-2 text-sm">
                    <li className="flex items-center gap-2 text-foreground">
                      <Check className="h-4 w-4 text-primary" />
                      {pack.credits} email credits
                    </li>
                    <li className="flex items-center gap-2 text-foreground">
                      <Check className="h-4 w-4 text-primary" />
                      AI summaries & categorization
                    </li>
                    <li className="flex items-center gap-2 text-foreground">
                      <Check className="h-4 w-4 text-primary" />
                      Telegram notifications
                    </li>
                    <li className="flex items-center gap-2 text-foreground">
                      <Check className="h-4 w-4 text-primary" />
                      Real-time Telegram alerts
                    </li>
                  </ul>
                  {pack.price === "Free" ? (
                    <Button className="w-full" variant="outline" onClick={signInWithGoogle}>
                      Start Free
                    </Button>
                  ) : (
                    <Button
                      className="w-full"
                      variant={pack.highlight ? "default" : "outline"}
                      asChild
                    >
                      <a href={CONTACT_LINKS.facebook} target="_blank" rel="noopener noreferrer">
                        <MessageCircle className="mr-2 h-4 w-4" />
                        Contact to Purchase
                      </a>
                    </Button>
                  )}
                </CardContent>
              </Card>
            </motion.div>
          ))}
        </div>

        <motion.div
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          className="mt-10 text-center"
        >
          <p className="mb-3 text-sm text-muted-foreground">
            Want to purchase credits? Reach out directly:
          </p>
          <div className="flex items-center justify-center gap-4">
            <a
              href={CONTACT_LINKS.facebook}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-full bg-accent px-5 py-2 text-sm font-medium text-accent-foreground transition-colors hover:bg-accent/80"
            >
              Facebook
            </a>
            <a
              href={CONTACT_LINKS.instagram}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-full bg-accent px-5 py-2 text-sm font-medium text-accent-foreground transition-colors hover:bg-accent/80"
            >
              Instagram
            </a>
          </div>
        </motion.div>
      </div>
    </section>
  );
};

export default PricingSection;
