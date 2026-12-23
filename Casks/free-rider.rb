cask "free-rider" do
  arch arm: "arm64", intel: "x64"

  version "0.39.0"
  sha256 arm:   "5a3bab20e40df9944b641eb1ead6268db9550307698f1194ec23f0a1b9d43308",
         intel: "fa95c8163e0fce4e05aa779d619db6a2ee51f7cd350076d00eab8ba7bc7ce6ae"

  url "https://github.com/dohyeon-kr/free-rider/releases/download/v#{version}/Free-Rider-#{version}-mac-#{arch}.dmg",
      verified: "github.com/dohyeon-kr/free-rider/"
  name "Free Rider"
  desc "All-free, open-source, local-first API client"
  homepage "https://dohyeon-kr.github.io/free-rider/"

  auto_updates true
  depends_on macos: ">= :ventura"

  app "Free Rider.app"
end
