import { motion } from "framer-motion";
import { Brain, Bell, Reply } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";

const features = [
  {
    icon: Brain,
    title: "Smart Summaries",
    description:
      "AI reads your emails and distills them into 10-word summaries so you know what matters instantly.",
  },
  {
    icon: Bell,
    title: "Telegram Alerts",
    description:
      "Get pinged on Telegram only for urgent emails. No noise, just the stuff that can't wait.",
  },
  {
    icon: Reply,
    title: "Quick Replies",
    description:
      "Reply with a short note on Telegram. AI turns it into a polished, professional email and sends it.",
  },
];

const FeaturesSection = () => (
  <section className="px-4 py-20">
    <div className="mx-auto max-w-5xl">
      <h2 className="mb-12 text-center text-3xl font-bold text-foreground">
        How it works
      </h2>
      <div className="grid gap-6 sm:grid-cols-3">
        {features.map((f, i) => (
          <motion.div
            key={f.title}
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ delay: i * 0.12, duration: 0.5 }}
          >
            <Card className="h-full border-border/60 bg-card/80 backdrop-blur-sm">
              <CardContent className="flex flex-col items-start gap-4 p-6">
                <div className="rounded-xl bg-accent p-3">
                  <f.icon className="h-6 w-6 text-accent-foreground" />
                </div>
                <h3 className="text-lg font-semibold text-foreground">
                  {f.title}
                </h3>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {f.description}
                </p>
              </CardContent>
            </Card>
          </motion.div>
        ))}
      </div>
    </div>
  </section>
);

export default FeaturesSection;
