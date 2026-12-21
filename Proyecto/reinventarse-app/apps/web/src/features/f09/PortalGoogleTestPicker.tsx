import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { EditDialog } from "../../shared/ui/AdministrativeUi.js";
import { portalApi } from "./portal-api.js";

export function PortalGoogleTestPicker({
  open,
  onClose,
  onChoose,
}: {
  open: boolean;
  onClose: () => void;
  onChoose: (email: string) => void;
}) {
  const accounts = useQuery({
    queryKey: ["portal-google-test-accounts"],
    queryFn: portalApi.localGoogleAccounts,
    enabled: open,
    retry: false,
  });
  const [selected, setSelected] = useState("");
  const [otherEmail, setOtherEmail] = useState("");
  const listed = accounts.data?.accounts ?? [];
  const usingOtherEmail = listed.length === 0 || selected === "other";
  const account = usingOtherEmail ? otherEmail.trim() : selected;

  function close() {
    setSelected("");
    setOtherEmail("");
    onClose();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!account) return;
    close();
    onChoose(account);
  }

  return (
    <EditDialog
      open={open}
      centered
      fitVisualViewport
      title="Elegí una cuenta de Google de prueba"
      onRequestClose={close}
    >
      {accounts.isPending ? (
        <p role="status">Cargando cuentas de prueba…</p>
      ) : (
        <form className="portal-form portal-test-google-form" onSubmit={submit}>
          {listed.length ? (
            <>
              <label htmlFor="portal-google-test-account">
                Cuenta de prueba
              </label>
              <select
                id="portal-google-test-account"
                value={selected}
                required
                onChange={(event) => setSelected(event.target.value)}
              >
                <option value="" disabled>
                  Seleccioná una cuenta
                </option>
                {listed.map((email) => (
                  <option key={email}>{email}</option>
                ))}
                <option value="other">Usar otra cuenta de prueba</option>
              </select>
            </>
          ) : null}
          {usingOtherEmail ? (
            <>
              <label htmlFor="portal-google-test-email">
                Correo de la cuenta de prueba
              </label>
              <input
                id="portal-google-test-email"
                type="email"
                required
                maxLength={254}
                value={otherEmail}
                onChange={(event) => setOtherEmail(event.target.value)}
              />
            </>
          ) : null}
          <button className="button" type="submit" disabled={!account}>
            Continuar con esta cuenta
          </button>
        </form>
      )}
    </EditDialog>
  );
}
