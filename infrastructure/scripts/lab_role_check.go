// Local acceptance helper. Build only against the verified deployed Go package.
// It has no Fabric client, signing key, network transport or writable ledger.
package main

import (
	"bytes"
	"crypto/sha256"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"time"

	"github.com/hyperledger/fabric-chaincode-go/v2/pkg/attrmgr"
	"trustguard/battery/domain"
)

type sample struct {
	Scenario    string
	MSP         string
	Certificate string
	Asset       json.RawMessage
	Transfer    json.RawMessage
}
type readOnlySample map[string][]byte

func (s readOnlySample) Get(key string) ([]byte, error) {
	if row, ok := s[key]; ok {
		return row, nil
	}
	if strings.HasPrefix(key, "request:") {
		return nil, nil
	}
	return nil, errors.New("unavailable fixture key")
}
func (s readOnlySample) Put(string, []byte) error      { return errors.New("writes disabled") }
func (s readOnlySample) Scan(string) ([][]byte, error) { return nil, errors.New("scans disabled") }

func check(in sample) error {
	block, _ := pem.Decode([]byte(in.Certificate))
	if block == nil {
		return errors.New("certificate required")
	}
	cert, err := x509.ParseCertificate(block.Bytes)
	if err != nil {
		return err
	}
	now := time.Now().UTC().Truncate(time.Second)
	if now.Before(cert.NotBefore) || now.After(cert.NotAfter) {
		return errors.New("certificate expired")
	}
	attrs, err := attrmgr.New().GetAttributesFromCert(cert)
	if err != nil || attrs == nil {
		return errors.New("certificate attributes unavailable")
	}
	role, found, err := attrs.Value("trustguard.role")
	if err != nil || !found {
		return errors.New("certificate role unavailable")
	}
	fingerprint := sha256.Sum256(cert.Raw)
	var a domain.Asset
	if err = json.Unmarshal(in.Asset, &a); err != nil || !a.Simulation {
		return errors.New("simulation asset required")
	}
	store := readOnlySample{"asset:" + a.ID: in.Asset}
	var action, expect string
	var input any
	switch in.Scenario {
	case "a1":
		if a.Type != "CELL" || role != "manufacturer" || in.MSP != domain.PackOrg {
			return errors.New("A1 fixture mismatch")
		}
		action, expect = "SubmitInspection", "FORBIDDEN: certificate role not permitted"
		// No result, source hash or report is created or signed.
		input = map[string]string{"assetId": a.ID}
	case "a4":
		var transfer domain.Transfer
		if err = json.Unmarshal(in.Transfer, &transfer); err != nil {
			return err
		}
		expiry, err := time.Parse(time.RFC3339, transfer.ExpiresAt)
		if err != nil || !expiry.After(now) || transfer.ID != "lab-six-a4-handoff" || transfer.State != "SENT" ||
			transfer.FromMSP != domain.PackOrg || transfer.ToMSP != domain.CellOrg || a.HolderMSP != transfer.FromMSP ||
			a.ID != transfer.PackID || role != "custodian" || in.MSP != transfer.FromMSP {
			return errors.New("A4 fixture mismatch")
		}
		store["transfer:"+transfer.ID] = in.Transfer
		action, expect = "AcceptTransfer", "FORBIDDEN: receiving custodian required"
		// Only the public ID. The sender is never presented with receipt evidence.
		input = map[string]string{"id": transfer.ID}
	case "a8":
		if a.State != "IN_USE" || a.Type != "PACK" || a.HolderMSP != domain.CellOrg || role != "manufacturer" || in.MSP != a.HolderMSP {
			return errors.New("A8 fixture mismatch")
		}
		action, expect = "RecordScrapConfirmation", "FORBIDDEN: certificate role not permitted"
		// A digest of this read-only observation; never a disposal statement or real submission.
		observation := sha256.Sum256(append([]byte("permission-check/"), in.Asset...))
		input = map[string]string{"assetId": a.ID, "at": now.Format(time.RFC3339), "evidenceHash": hex.EncodeToString(observation[:])}
	default:
		return errors.New("unsupported check")
	}
	id := hex.EncodeToString(fingerprint[:])
	engine := domain.Engine{Store: store, Actor: domain.Actor{MSP: in.MSP, ID: id, Role: role}, TxID: "isolated-permission-check", Now: now}
	data, err := json.Marshal(input)
	if err != nil {
		return err
	}
	cmd, err := json.Marshal(domain.Command{RequestID: "isolated-permission-check", Action: action, Data: data})
	if err != nil {
		return err
	}
	_, err = engine.Execute(cmd)
	if err == nil || err.Error() != expect {
		return errors.New("expected role decision not observed")
	}
	return json.NewEncoder(os.Stdout).Encode(map[string]string{"code": "FORBIDDEN", "rule": expect, "role": role, "fingerprint": id})
}
func main() {
	raw, err := io.ReadAll(io.LimitReader(os.Stdin, 131073))
	if err == nil && len(raw) <= 131072 {
		var in sample
		decoder := json.NewDecoder(bytes.NewReader(raw))
		decoder.DisallowUnknownFields()
		if err = decoder.Decode(&in); err == nil {
			err = check(in)
		}
	} else {
		err = errors.New("input limit")
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "isolated check failed")
		os.Exit(1)
	}
}
