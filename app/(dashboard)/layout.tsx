import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getCompanySubscriptionState } from "@/lib/subscription";

import { DashboardGuide } from "../src/components/VideoGuide";
import FeedbackWidget from "../src/components/FeedbackWidget";
import DashboardClient from "../DashboardClient";
/** OLD VERSION */
import InterfaceProvider from "../src/components/InterfaceProvider";
import { interfaceCookieName, LEGACY_INTERFACE_ENABLED, resolveInterface } from "@/lib/interface";

const HELENAS_CLEANERS_ID = "f1aef0e2-e0fd-4b2b-9b5e-1c64eac71460";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();
  const h = await headers();
  const host = (h.get("x-forwarded-host") || h.get("host") || "").toLowerCase().split(":")[0];
  const isDemo = host.startsWith("demo.") && (process.env.NODE_ENV === "development" || process.env.ALLOW_DEV_LOGIN === "true");

  if (!user) {
    if (isDemo) {
      redirect("/demo");
    }
    redirect("/landing");
  }

  const subscription = isDemo
    ? {
        hasAccess: true,
        billingExempt: true,
        status: "exempt",
        cancelAtPeriodEnd: false,
        dateTo: null,
        trialEnd: null,
        planId: null,
        planName: null,
        stripeCustomerId: null,
        stripeSubscriptionId: null,
      }
    : await getCompanySubscriptionState(user.company_id);

  return (
    /** OLD VERSION */
    <InterfaceProvider
      key={`${user.company_id}:${user.id}`}
      userId={user.id}
      companyId={user.company_id}
      enabled={LEGACY_INTERFACE_ENABLED}
      initialMode={resolveInterface((await cookies()).get(interfaceCookieName(user.id, user.company_id))?.value, LEGACY_INTERFACE_ENABLED)}
    >
      <DashboardGuide />
      <DashboardClient
        user={user}
        subscription={subscription}
        feedbackWidget={user.company_id === HELENAS_CLEANERS_ID ? <FeedbackWidget /> : null}
      >
        {children}
      </DashboardClient>
    </InterfaceProvider>
  );
}

// import { redirect } from "next/navigation";
// import { getCurrentUser } from "@/lib/auth";

// import Sidebar from "../src/components/Sidebar";
// import Header from "../src/components/Header";
// import DateProvider from "../src/components/DateProvider";
// import { UserProvider } from "../src/components/UserProvider";
// import Chat from "../src/components/Chat";
// import { useState } from "react";


// export default async function DashboardLayout({
//   children,
// }: {
//   children: React.ReactNode;
// }) {
//   const [openChat, setOpenChat] = useState(false);

//   const user = await getCurrentUser();
//   console.log('(dashboard) user')
//   console.log(user)
  

//   if (!user) {
//     redirect("/landing");
//   }


//   return (
//     <UserProvider user={user}>
//       <DateProvider>

//         <Sidebar user={user} />

//         <div>
//           <Header
//             user_name={user.name}
//             user_role={user.role}
//             />

//           <Chat openChat={openChat} setOpenChat={setOpenChat}></Chat>
//           {children}

//         </div>

//       </DateProvider>
//     </UserProvider>
//   );
// }
