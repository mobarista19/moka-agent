import { Simulator } from "./Simulator";

export default async function SimulatorPage({
  searchParams,
}: {
  searchParams: Promise<{ clinic?: string }>;
}) {
  const { clinic } = await searchParams;
  return (
    <Simulator
      initialClinic={
        clinic === "sandton-smile-dental" ? clinic : "soweto-family-gp"
      }
    />
  );
}
