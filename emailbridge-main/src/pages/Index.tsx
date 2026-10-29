import { useAuth } from "@/hooks/useAuth";
import { Navigate } from "react-router-dom";
import HeroSection from "@/components/landing/HeroSection";
import FeaturesSection from "@/components/landing/FeaturesSection";
import PitchSection from "@/components/landing/PitchSection";
import WhyDifferentSection from "@/components/landing/WhyDifferentSection";
import PricingSection from "@/components/landing/PricingSection";
import Footer from "@/components/landing/Footer";

const Index = () => {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  if (user) return <Navigate to="/dashboard" replace />;

  return (
    <div className="min-h-screen bg-background">
      <HeroSection />
      <FeaturesSection />
      <PitchSection />
      <WhyDifferentSection />
      <PricingSection />
      <Footer />
    </div>
  );
};

export default Index;
