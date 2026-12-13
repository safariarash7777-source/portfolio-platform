import { notFound } from "next/navigation";
import ServiceCenter from "@/components/ServiceCenter";
import { servicesEnabled } from "@/lib/service-center/enabled";
export default function ServicesPage(){
  if(!servicesEnabled()) notFound();
  return <ServiceCenter admin />;
}
