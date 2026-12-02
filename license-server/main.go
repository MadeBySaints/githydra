// Gitstar license server.
// One license = one machine. Clients activate with (key, machine_hash) and receive an
// Ed25519-signed token that the app verifies offline with the embedded public key.
package main

import (
	"crypto/ed25519"
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

const (
	tokenTTL      = 7 * 24 * time.Hour  // offline grace: app works this long without a successful check
	transferEvery = 30 * 24 * time.Hour // a license may move machines at most once per period
)

type server struct {
	db   *sql.DB
	priv ed25519.PrivateKey
}

type tokenPayload struct {
	License string `json:"license"`
	Machine string `json:"machine"`
	Plan    string `json:"plan"`
	Expires int64  `json:"exp"`
}

func main() {
	dataDir := env("DATA_DIR", "/data")
	_ = os.MkdirAll(dataDir, 0o700)
	db, err := sql.Open("sqlite", filepath.Join(dataDir, "licenses.db")+"?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)")
	if err != nil {
		log.Fatal(err)
	}
	if _, err = db.Exec(schema); err != nil {
		log.Fatal(err)
	}
	s := &server{db: db, priv: loadOrCreateKey(filepath.Join(dataDir, "signing.key"))}
	log.Printf("public key (embed in app): %s", base64.StdEncoding.EncodeToString(s.priv.Public().(ed25519.PublicKey)))

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { w.Write([]byte("ok")) })
	mux.HandleFunc("POST /v1/activate", s.activate)
	mux.HandleFunc("POST /v1/heartbeat", s.activate) // same logic: renews the token if still bound + active
	mux.HandleFunc("POST /v1/deactivate", s.deactivate)
	mux.HandleFunc("GET /v1/ad", s.ad)
	// TODO: POST /v1/stripe/webhook creates/updates licenses (checkout.session.completed, subscription.*).
	log.Fatal(http.ListenAndServe(env("ADDR", ":8030"), limit(mux)))
}

const schema = `
CREATE TABLE IF NOT EXISTS licenses (
  key             TEXT PRIMARY KEY,
  email           TEXT NOT NULL,
  stripe_customer TEXT,
  status          TEXT NOT NULL DEFAULT 'active',   -- active | past_due | canceled
  paid_until      INTEGER NOT NULL,                  -- unix seconds
  machine_hash    TEXT,                              -- bound machine, NULL = unbound
  bound_at        INTEGER
);`

type req struct {
	Key     string `json:"key"`
	Machine string `json:"machine"` // sha256 hex of the machine fingerprint, computed client-side
}

func (s *server) activate(w http.ResponseWriter, r *http.Request) {
	in, ok := readReq(w, r)
	if !ok {
		return
	}
	var status, bound string
	var paidUntil int64
	var boundAt sql.NullInt64
	var boundHash sql.NullString
	err := s.db.QueryRow(`SELECT status, paid_until, machine_hash, bound_at FROM licenses WHERE key=?`, in.Key).
		Scan(&status, &paidUntil, &boundHash, &boundAt)
	if err != nil {
		fail(w, 404, "unknown license")
		return
	}
	bound = boundHash.String
	now := time.Now()
	if status != "active" || paidUntil < now.Unix() {
		fail(w, 402, "license not active")
		return
	}
	if bound != "" && bound != in.Machine {
		fail(w, 409, "license is bound to another machine; deactivate it there first")
		return
	}
	if bound == "" {
		if boundAt.Valid && now.Sub(time.Unix(boundAt.Int64, 0)) < transferEvery {
			fail(w, 429, "license was moved recently; try again later")
			return
		}
		if _, err = s.db.Exec(`UPDATE licenses SET machine_hash=?, bound_at=? WHERE key=?`, in.Machine, now.Unix(), in.Key); err != nil {
			fail(w, 500, "db error")
			return
		}
	}
	exp := now.Add(tokenTTL)
	if lim := time.Unix(paidUntil, 0); lim.Before(exp) {
		exp = lim
	}
	writeJSON(w, map[string]any{"token": s.sign(tokenPayload{License: in.Key, Machine: in.Machine, Plan: "pro", Expires: exp.Unix()}), "expires": exp.Unix()})
}

func (s *server) deactivate(w http.ResponseWriter, r *http.Request) {
	in, ok := readReq(w, r)
	if !ok {
		return
	}
	res, _ := s.db.Exec(`UPDATE licenses SET machine_hash=NULL WHERE key=? AND machine_hash=?`, in.Key, in.Machine)
	if n, _ := res.RowsAffected(); n == 0 {
		fail(w, 404, "not bound to this machine")
		return
	}
	writeJSON(w, map[string]any{"ok": true})
}

// ad serves the BoardHydra sponsor card; editable without an app release.
func (s *server) ad(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, map[string]string{"title": "BoardHydra", "body": "Run your whole team from one board. Free to start.", "url": "https://boardhydra.com", "cta": "Take a look"})
}

func (s *server) sign(p tokenPayload) string {
	body, _ := json.Marshal(p)
	sig := ed25519.Sign(s.priv, body)
	return base64.RawURLEncoding.EncodeToString(body) + "." + base64.RawURLEncoding.EncodeToString(sig)
}

func readReq(w http.ResponseWriter, r *http.Request) (req, bool) {
	var in req
	r.Body = http.MaxBytesReader(w, r.Body, 4<<10)
	if json.NewDecoder(r.Body).Decode(&in) != nil || in.Key == "" || len(in.Machine) != 64 {
		fail(w, 400, "bad request")
		return in, false
	}
	if _, err := hex.DecodeString(in.Machine); err != nil {
		fail(w, 400, "bad machine hash")
		return in, false
	}
	return in, true
}

func loadOrCreateKey(path string) ed25519.PrivateKey {
	if b, err := os.ReadFile(path); err == nil && len(b) == ed25519.PrivateKeySize {
		return b
	}
	_, priv, _ := ed25519.GenerateKey(rand.Reader)
	if err := os.WriteFile(path, priv, 0o600); err != nil {
		log.Fatal(err)
	}
	return priv
}

func fail(w http.ResponseWriter, code int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(map[string]string{"error": msg})
}
func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}
func env(k, d string) string {
	if v := strings.TrimSpace(os.Getenv(k)); v != "" {
		return v
	}
	return d
}

// limit is a tiny per-IP rate limiter (behind Cloudflare, so trust CF-Connecting-IP).
func limit(next http.Handler) http.Handler {
	hits := map[string][]time.Time{}
	var mu = make(chan struct{}, 1)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ip := r.Header.Get("CF-Connecting-IP")
		if ip == "" {
			ip = r.RemoteAddr
		}
		mu <- struct{}{}
		cut := time.Now().Add(-time.Minute)
		kept := hits[ip][:0]
		for _, t := range hits[ip] {
			if t.After(cut) {
				kept = append(kept, t)
			}
		}
		kept = append(kept, time.Now())
		hits[ip] = kept
		over := len(kept) > 30
		<-mu
		if over {
			fail(w, 429, "slow down")
			return
		}
		next.ServeHTTP(w, r)
	})
}
