package main

import (
	"crypto/ed25519"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func testServer(t *testing.T) *server {
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	if _, err = db.Exec(schema); err != nil {
		t.Fatal(err)
	}
	_, priv, _ := ed25519.GenerateKey(rand.Reader)
	return &server{db: db, priv: priv}
}

func call(h http.HandlerFunc, key, machine string) int {
	r := httptest.NewRequest("POST", "/", strings.NewReader(`{"key":"`+key+`","machine":"`+machine+`"}`))
	w := httptest.NewRecorder()
	h(w, r)
	return w.Code
}

func TestOneMachinePerLicense(t *testing.T) {
	s := testServer(t)
	a, b := strings.Repeat("a", 64), strings.Repeat("b", 64)
	paid := time.Now().Add(30 * 24 * time.Hour).Unix()
	s.db.Exec(`INSERT INTO licenses(key,email,paid_until) VALUES('K1','x@y.z',?)`, paid)

	if c := call(s.activate, "K1", a); c != 200 {
		t.Fatalf("first activate = %d", c)
	}
	if c := call(s.activate, "K1", a); c != 200 {
		t.Fatalf("heartbeat same machine = %d", c)
	}
	if c := call(s.activate, "K1", b); c != 409 {
		t.Fatalf("second machine = %d, want 409", c)
	}
	if c := call(s.deactivate, "K1", a); c != 200 {
		t.Fatalf("deactivate = %d", c)
	}
	if c := call(s.activate, "K1", b); c != 429 {
		t.Fatalf("transfer inside 30 days = %d, want 429", c)
	}
	s.db.Exec(`UPDATE licenses SET bound_at=? WHERE key='K1'`, time.Now().Add(-31*24*time.Hour).Unix())
	if c := call(s.activate, "K1", b); c != 200 {
		t.Fatalf("transfer after 30 days = %d", c)
	}
}

func TestInactiveAndTokenVerifies(t *testing.T) {
	s := testServer(t)
	a := strings.Repeat("a", 64)
	s.db.Exec(`INSERT INTO licenses(key,email,paid_until,status) VALUES('OLD','x@y.z',?, 'active')`, time.Now().Add(-time.Hour).Unix())
	if c := call(s.activate, "OLD", a); c != 402 {
		t.Fatalf("expired = %d, want 402", c)
	}
	s.db.Exec(`INSERT INTO licenses(key,email,paid_until) VALUES('OK','x@y.z',?)`, time.Now().Add(time.Hour).Unix())
	w := httptest.NewRecorder()
	s.activate(w, httptest.NewRequest("POST", "/", strings.NewReader(`{"key":"OK","machine":"`+a+`"}`)))
	var out struct{ Token string }
	json.NewDecoder(w.Body).Decode(&out)
	if !strings.Contains(out.Token, ".") {
		t.Fatal("no token")
	}
}
