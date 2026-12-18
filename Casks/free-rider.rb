cask "free-rider" do
  arch arm: "arm64", intel: "x64"

  version "0.37.0"
  sha256 arm:   "2dbe62d40105f316a1d4ffdd9aa3843e0ab09b7543edcde45b485afe3f5e439c",
         intel: "e29ecedee1cc95720d4c363c794a72f8dab3b775f7cad781da27b36b2802b8a2"

  url "https://github.com/dohyeon-kr/free-rider/releases/download/v#{version}/Free-Rider-#{version}-mac-#{arch}.dmg",
      verified: "github.com/dohyeon-kr/free-rider/"
  name "Free Rider"
  desc "All-free, open-source, local-first API client"
  homepage "https://dohyeon-kr.github.io/free-rider/"

  auto_updates true
  depends_on macos: ">= :ventura"

  app "Free Rider.app"
end
