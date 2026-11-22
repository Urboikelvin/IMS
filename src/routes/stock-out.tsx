import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { RequireAuth } from "@/components/RequireAuth";
import {
  DataTable,
  EmptyRow,
  Field,
  Panel,
  SelectInput,
  SubmitButton,
  TextInput,
} from "@/components/inventory-ui";
import { errorMessage, fetchItems, fetchStockOut, localDateString } from "@/lib/inventory";
import { useDepartments } from "@/hooks/use-session";
import { APP_NAME } from "@/lib/brand";

export const Route = createFileRoute("/stock-out")({
  head: () => ({
    meta: [
      { title: `Stock Out • ${APP_NAME}` },
      {
        name: "description",
        content: "Log daily issuance with validation that prevents negative stock balances.",
      },
      { property: "og:title", content: `Stock Out • ${APP_NAME}` },
      { property: "og:description", content: "Log daily issuance for your inventory." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: () => (
    <RequireAuth>
      <StockOutPage />
    </RequireAuth>
  ),
});

const today = () => localDateString();

function StockOutPage() {
  const queryClient = useQueryClient();
  const items = useQuery({ queryKey: ["items"], queryFn: fetchItems });
  const history = useQuery({ queryKey: ["stock-out"], queryFn: fetchStockOut });
  const departments = useDepartments();

  const [itemId, setItemId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [date, setDate] = useState(today());
  const [recipientDept, setRecipientDept] = useState("");
  const [recipientDeptTouched, setRecipientDeptTouched] = useState(false);
  const [recipientPerson, setRecipientPerson] = useState("");
  const [notes, setNotes] = useState("");

  const list = items.data ?? [];
  const byId = new Map(list.map((item) => [item.id, item]));
  const selected = byId.get(itemId);
  const departmentName = new Map((departments.data ?? []).map((d) => [d.id, d.name]));

  // Convenience default: picking an item defaults the recipient department
  // to that item's own department (the common case — same-team issuance).
  // Someone can still change it for the transfer case, and once they've
  // touched it manually we stop overriding their choice on later item picks.
  useEffect(() => {
    if (selected && !recipientDeptTouched) {
      setRecipientDept(selected.department_id);
    }
  }, [selected, recipientDeptTouched]);

  const mutation = useMutation({
    mutationFn: async () => {
      const { data: userData } = await supabase.auth.getUser();
      const { error } = await supabase.from("stock_out").insert({
        item_id: itemId,
        quantity: Number(quantity),
        date,
        recipient: recipientPerson.trim() || null,
        recipient_department_id: recipientDept || null,
        notes: notes.trim() || null,
        logged_by: userData.user?.id ?? null,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Issuance recorded.");
      setItemId("");
      setQuantity("");
      setRecipientDept("");
      setRecipientDeptTouched(false);
      setRecipientPerson("");
      setNotes("");
      queryClient.invalidateQueries({ queryKey: ["items"] });
      queryClient.invalidateQueries({ queryKey: ["stock-out"] });
    },
    onError: (error) => toast.error(errorMessage(error, "Could not save entry.")),
  });

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!itemId) {
      toast.error("Select an item.");
      return;
    }
    const qty = Number(quantity);
    if (!(qty > 0)) {
      toast.error("Quantity must be greater than zero.");
      return;
    }
    if (selected && qty > selected.current_balance) {
      toast.error(`Only ${selected.current_balance} ${selected.unit} available.`);
      return;
    }
    if (!date) {
      toast.error("Choose a date.");
      return;
    }
    if (!recipientDept) {
      toast.error("Choose which department received this.");
      return;
    }
    if (!recipientPerson.trim()) {
      toast.error("Enter who received this.");
      return;
    }
    mutation.mutate();
  }

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Stock Out</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Daily issuance — balances can never go negative.
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-[380px_1fr]">
        <Panel title="New issuance">
          <form onSubmit={submit} className="flex flex-col gap-4">
            <Field label="Item">
              <SelectInput value={itemId} onChange={(e) => setItemId(e.target.value)}>
                <option value="">Select item…</option>
                {list.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} ({item.current_balance} {item.unit})
                  </option>
                ))}
              </SelectInput>
            </Field>
            <Field label="Quantity">
              <TextInput
                type="number"
                min={1}
                max={selected?.current_balance}
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                placeholder="0"
              />
            </Field>
            {selected ? (
              <p className="text-xs text-muted-foreground">
                Available: <span className="font-mono">{selected.current_balance}</span>{" "}
                {selected.unit}
              </p>
            ) : null}
            <Field label="Date">
              <TextInput type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
            <Field label="Department">
              <SelectInput
                value={recipientDept}
                onChange={(e) => {
                  setRecipientDept(e.target.value);
                  setRecipientDeptTouched(true);
                }}
              >
                <option value="">Select department…</option>
                {(departments.data ?? []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </SelectInput>
              {selected && recipientDept && recipientDept !== selected.department_id ? (
                <p className="mt-1 text-xs text-warning-strong">
                  Transfer: leaving{" "}
                  {departmentName.get(selected.department_id) ?? "this item's department"}, going to{" "}
                  {departmentName.get(recipientDept) ?? "another department"}.
                </p>
              ) : null}
            </Field>
            <Field label="Person">
              <TextInput
                value={recipientPerson}
                onChange={(e) => setRecipientPerson(e.target.value)}
                placeholder="Who received it"
              />
            </Field>
            <Field label="Notes">
              <TextInput
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional"
              />
            </Field>
            <SubmitButton disabled={mutation.isPending}>
              {mutation.isPending ? "Saving…" : "Record Issuance"}
            </SubmitButton>
          </form>
        </Panel>

        <Panel title="History" padded={false}>
          <DataTable head={["Item", "Department", "Person", "Date", "Qty"]}>
            {(history.data ?? []).length === 0 ? (
              <EmptyRow colSpan={5}>No issuance logged yet.</EmptyRow>
            ) : (
              (history.data ?? []).map((movement) => (
                <tr key={movement.id}>
                  <td className="px-6 py-3 font-medium">
                    {byId.get(movement.item_id)?.name ?? "—"}
                  </td>
                  <td className="px-6 py-3 text-muted-foreground">
                    {movement.recipient_department_id
                      ? (departmentName.get(movement.recipient_department_id) ?? "—")
                      : "—"}
                  </td>
                  <td className="px-6 py-3 text-muted-foreground">{movement.recipient ?? "—"}</td>
                  <td className="px-6 py-3 font-mono text-xs text-muted-foreground">
                    {movement.date}
                  </td>
                  <td className="px-6 py-3 text-right font-mono text-destructive">
                    −{movement.quantity}
                  </td>
                </tr>
              ))
            )}
          </DataTable>
        </Panel>
      </div>
    </div>
  );
}
